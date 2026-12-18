// Search files, proxy addresses and the Supabase copy, checked against a fake Supabase.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, spawnSync, execFile } = require('child_process');

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const seed = require('./catalog-seed.json');
const root = f => path.join(__dirname, f);

test('search files, and orders, prices, stock, photos and searches survive a restart through Supabase', async t => {
  const tables = { products: new Map(), orders: new Map(), search_logs: new Map() }, files = new Map();
  let down = false, serial = 0;
  const fake = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks), url = new URL(req.url, 'http://x');
      if (req.headers.apikey !== 'sb_secret_test' || req.headers.authorization) return res.writeHead(401).end('bad key');
      if (down) return res.writeHead(500).end('down');
      if (url.pathname.startsWith('/storage/v1/object/product-photos/')) { files.set(url.pathname.split('/').pop(), raw); return res.end('{}'); }
      const table = tables[url.pathname.replace('/rest/v1/', '')];
      if (!table) return res.writeHead(404).end('no such table');
      if (req.method === 'POST') {
        const rows = JSON.parse(raw);
        assert.equal(new Set(rows.map(r => Object.keys(r).join())).size, 1, 'every row in one request has the same columns');
        for (const row of rows) {
          const id = row.id ?? ++serial;
          table.set(id, { created_at: new Date().toISOString(), ...row, id });
        }
        return res.writeHead(201).end();
      }
      const [column, way] = url.searchParams.get('order').split(',')[0].split('.');
      const rows = [...table.values()].sort((a, b) => (a[column] > b[column] ? 1 : -1) * (way === 'desc' ? -1 : 1));
      const from = Number(url.searchParams.get('offset')), size = Math.min(1000, Number(url.searchParams.get('limit')));
      const columns = url.searchParams.get('select').split(',');
      res.end(JSON.stringify(rows.slice(from, from + size).map(r => Object.fromEntries(columns.map(c => [c, r[c] ?? null])))));
    });
  });
  const supabaseUrl = `http://127.0.0.1:${await listen(fake)}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kirana-'));
  let child;
  const stop = () => { child?.removeAllListeners('exit'); child?.kill(); };
  t.after(() => { stop(); fake.close(); fake.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });

  const env = port => ({ ...process.env, PORT: String(port), NODE_ENV: 'production', HOST: '127.0.0.1', ADMIN_USER: 'owner', ADMIN_PASS: 'test-pass-123', TRUST_PROXY: '1', SITE_URL: 'https://shop.example/', DATA_DIR: path.join(dir, 'data'), RENDER: '',
    SUPABASE_URL: supabaseUrl, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test' });
  const refused = extra => spawnSync(process.execPath, [root('server.js')], { env: { ...env(0), ...extra }, encoding: 'utf8', timeout: 20000 });
  assert.match(refused({ ADMIN_PASS: '' }).stderr, /ADMIN_PASS/, 'production refuses to start without a password');
  assert.match(refused({ RENDER: 'true', SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '' }).stderr, /SUPABASE_URL/, 'Render refuses to start without a database');

  const free = await new Promise(r => { const s = http.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
  const start = () => new Promise((resolve, reject) => {
    child = spawn(process.execPath, [root('server.js')], { env: env(free) });
    child.stdout.on('data', d => /Shop:/.test(d) && resolve());
    child.on('exit', code => reject(new Error('server exited ' + code)));
  });
  await start();
  assert.equal(tables.products.size, seed.products.length, 'a new database is filled on first start');
  stop();
  tables.products.clear();

  // The seed script runs beside this process, which has to stay free to answer it.
  const runSeed = () => new Promise((resolve, reject) => execFile(process.execPath, [root('scripts/seed-supabase.js')], { env: env(0) }, (e, out) => e ? reject(e) : resolve(out)));
  await runSeed();
  assert.equal(tables.products.size, seed.products.length, 'every product is in the database');
  assert.equal(tables.products.get('toor-1').mrp, null, 'no MRP is made up');

  await start();
  const base = `http://127.0.0.1:${free}`;

  assert.match(await (await fetch(base + '/robots.txt')).text(), /Sitemap: https:\/\/shop\.example\/sitemap\.xml/);
  assert.match(await (await fetch(base + '/sitemap.xml')).text(), /<loc>https:\/\/shop\.example\/<\/loc>/);
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /"@type":"GroceryStore"/);
  assert.match(home, /property="og:title" content="Kolla Butchu Raju Kirana Shop \|/);
  assert.match(home, /rel="canonical" href="https:\/\/shop\.example\/"/);
  assert.match(await (await fetch(base + '/shop')).text(), /rel="canonical" href="https:\/\/shop\.example\/shop"/);
  assert.doesNotMatch(await (await fetch(base + '/robots.txt')).text(), /Disallow: \/shop/);

  let cookie = '', visitor = 0;
  const post = (url, body, type = 'application/json') => fetch(base + url, { method: 'POST', headers: { 'content-type': type, cookie, 'x-forwarded-for': `203.0.113.${++visitor}`, 'x-forwarded-proto': 'https' }, body: type === 'application/json' ? JSON.stringify(body) : body });
  const get = url => fetch(base + url, { headers: { cookie }, redirect: 'manual' });
  const signIn = async () => {
    const res = await post('/api/admin/login', { user: 'owner', pass: 'test-pass-123' });
    assert.match(res.headers.get('set-cookie'), /; Secure/);
    cookie = res.headers.get('set-cookie').split(';')[0];
  };
  const catalogue = async () => (await (await get('/api/catalog')).json()).products;
  const product = async id => (await catalogue()).find(p => p.id === id);
  const counted = async id => (await (await get('/api/admin/products')).json()).products.find(p => p.id === id).stock;
  await signIn();

  assert.equal((await post('/api/admin/products/toor-1', { price: 123, stock: 5 })).status, 200);
  const good = { items: [{ id: 'toor-1', qty: 2 }], name: 'Lakshmi', phone: '+91 98765 43210', address: '2-14 Main Road, Temple Street', pincode: '533001' };
  const order = await post('/api/orders', good);
  assert.equal(order.status, 200);
  const { id } = await order.json();
  assert.equal(tables.orders.get(id).total_inr > 0 && tables.orders.get(id).phone, '9876543210', 'the order is stored before the customer is told');
  assert.equal((await post('/api/admin/orders/' + id, { action: 'accept' })).status, 200);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const { image } = await (await post('/api/admin/image/toor-1', jpg, 'image/jpeg')).json();
  assert.equal((await post('/api/admin/import', 'id,stock\nsugar-1,9\n', 'text/csv')).status, 200);
  await post('/api/search', { q: 'mangoes' });
  const own = await (await post('/api/admin/products', { cat: 0, brand: 'Own', name: 'Test sweet', size: '1 kg', price: 50 })).json();
  await new Promise(r => setTimeout(r, 300)); // searches are sent after the reply

  // Nothing changes anywhere when the database is unreachable.
  down = true;
  assert.equal((await post('/api/orders', good)).status, 503);
  assert.equal((await post('/api/admin/products/toor-1', { price: 999 })).status, 503);
  assert.equal((await post('/api/admin/orders/' + id, { action: 'cancel' })).status, 503);
  down = false;
  assert.equal((await product('toor-1')).price, 123, 'the unsaved price was undone');
  assert.equal(await counted('toor-1'), 3, 'and the unsaved orders and cancel');
  assert.equal(tables.orders.size, 1);

  // A free host restarts with an empty disk.
  stop();
  fs.rmSync(path.join(dir, 'data'), { recursive: true, force: true });
  await start();
  await signIn();
  assert.equal((await (await get(`/api/orders/${id}`)).json()).status, 'packing');
  assert.equal((await product('toor-1')).price, 123);
  assert.equal(await counted('toor-1'), 3);
  assert.equal(await counted('sugar-1'), 9);
  assert.equal((await product(own.id)).price, 50, 'a product added by the owner');
  assert.equal((await product('toor-1')).image, image);
  const photo = await get(image);
  assert.equal(photo.headers.get('location'), `${supabaseUrl}/storage/v1/object/public/product-photos/${image.split('/').pop()}`);
  assert.deepEqual(files.get(image.split('/').pop()), jpg);
  assert.equal((await (await get('/api/admin/searches')).json()).terms[0].term, 'mangoes');

  // Cancelling after the restart still returns the stock; a price cut shows no made-up discount.
  assert.equal((await post('/api/admin/orders/' + id, { action: 'cancel' })).status, 200);
  assert.equal(await counted('toor-1'), 5);
  await post('/api/admin/products/toor-1', { price: 100 });
  assert.deepEqual([(await product('toor-1')).price, (await product('toor-1')).mrp], [100, 100]);

  // Seeding again, after a catalogue update, keeps what the owner changed.
  await runSeed();
  assert.equal(tables.products.get('toor-1').selling_price, 100);
  assert.equal(tables.products.get('sugar-1').stock_qty, 9);
});
