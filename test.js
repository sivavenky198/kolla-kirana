// Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp, parseCsv } = require('./server');

const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));

test('one product list: order, stock, pipeline, tracking, prices, CSV, search log, sign in', async t => {
  delete process.env.DISPATCH_URL;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kirana-'));
  const app = createApp({ dataDir: dir, user: 'owner', pass: 'test-pass-123' });
  const base = await listen(app);

  let booked;
  const partner = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      booked = JSON.parse(raw);
      res.end(JSON.stringify({ captainName: 'Ravi', captainPhone: '9000000001', trackingUrl: 'javascript:alert(1)' }));
    });
  });
  const partnerUrl = await listen(partner);
  t.after(() => { app.close(); partner.close(); delete process.env.DISPATCH_URL; fs.rmSync(dir, { recursive: true, force: true }); });

  let cookie = '';
  const send = (url, body, type = 'application/json') => fetch(base + url, { method: 'POST', headers: { 'content-type': type, cookie }, body: type === 'application/json' ? JSON.stringify(body) : body });
  const get = url => fetch(base + url, { headers: { cookie } });
  const catalogue = async () => (await (await get('/api/catalog')).json()).products;
  const product = async id => (await catalogue()).find(p => p.id === id);
  const good = { items: [{ id: 'toor-1', qty: 2, price: 1 }], name: 'Lakshmi', phone: '+91 98765 43210', address: '2-14 Main Road, Temple Street', pincode: '533001' };

  // Admin is closed without a sign in.
  for (const url of ['/api/admin/orders', '/api/admin/products', '/api/admin/searches', '/api/admin/products.csv']) assert.equal((await get(url)).status, 401, url);
  assert.equal((await send('/api/admin/products/toor-1', { price: 1 })).status, 401);
  assert.equal((await send('/api/admin/login', { user: 'owner', pass: 'wrong' })).status, 401);
  const login = await send('/api/admin/login', { user: 'owner', pass: 'test-pass-123' });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  cookie = login.headers.get('set-cookie').split(';')[0];

  // Catalogue: complete, unique, pictured or not, never leaking counts.
  const all = await catalogue();
  assert.ok(all.length > 2000);
  assert.equal(new Set(all.map(p => p.id)).size, all.length, 'ids are unique');
  assert.ok(all.every(p => /^[a-z0-9-]+$/.test(p.id) && p.price > 0 && p.mrp === p.price && p.name && p.size && p.stock === undefined && p.ok), 'complete, no made-up discount');

  // Orders
  for (const change of [{ items: [] }, { items: [{ id: 'nope', qty: 1 }] }, { items: [{ id: 'toor-1', qty: -3 }] }, { items: [{ id: 'toor-1', qty: 21 }] }, { phone: '12345' }, { pincode: 'abcdef' }, { address: 'x' }]) {
    assert.equal((await send('/api/orders', { ...good, ...change })).status, 400, JSON.stringify(change));
  }
  assert.equal((await send('/api/orders', good, 'text/plain')).status, 400, 'cross-site form posts are refused');

  // The owner's price and stock reach the shop and the order.
  assert.equal((await send('/api/admin/products/toor-1', { price: 150, stock: 3 })).status, 200);
  assert.deepEqual([(await product('toor-1')).price, (await product('toor-1')).mrp], [150, 150]);
  assert.equal((await send('/api/admin/products/toor-1', { mrp: 100 })).status, 400, 'MRP below the selling price');
  assert.equal((await send('/api/orders', { ...good, items: [{ id: 'toor-1', qty: 4 }] })).status, 400, 'more than the stock');
  const placed = await (await send('/api/orders', good)).json();
  assert.equal(placed.subtotal, 300, 'price comes from the shop, not the browser');
  assert.equal(placed.deliveryFee, 40);
  assert.match(placed.id, /^[A-Z0-9]{8}$/);
  const admin = async id => (await (await get('/api/admin/products')).json()).products.find(p => p.id === id);
  assert.equal((await admin('toor-1')).stock, 1, 'stock goes down');

  const view = await (await get(`/api/orders/${placed.id}`)).json();
  assert.equal(view.customer, undefined, 'public view leaks no address');
  const mine = await (await send('/api/track', { phone: '9876543210' })).json();
  assert.equal(mine.orders.length, 1);
  assert.ok(mine.orders[0].status === 'new' && !mine.orders[0].items && !mine.orders[0].id, 'a phone number shows status only');

  // Cancel puts the stock back.
  const other = await (await send('/api/orders', { ...good, items: [{ id: 'toor-1', qty: 1 }] })).json();
  assert.equal((await product('toor-1')).ok, false, 'sold out disables it');
  assert.equal((await send(`/api/admin/orders/${other.id}`, { action: 'cancel' })).status, 200);
  assert.equal((await admin('toor-1')).stock, 1);

  // Pipeline
  const act = (action, extra) => send(`/api/admin/orders/${placed.id}`, { action, ...extra });
  assert.equal((await act('delivered')).status, 409, 'cannot skip steps');
  assert.equal((await act('toString')).status, 400);
  assert.equal((await act('accept')).status, 200);
  assert.equal((await act('paid')).status, 200);
  assert.equal((await (await act('ready')).json()).dispatch.state, 'manual', 'no partner configured');
  process.env.DISPATCH_URL = partnerUrl;
  const auto = await (await act('rebook')).json();
  assert.equal(booked.orderId, placed.id);
  assert.equal(booked.drop.phone, '9876543210');
  assert.equal(auto.dispatch.captainName, 'Ravi');
  assert.equal(auto.dispatch.trackingUrl, '', 'only https tracking links');
  process.env.DISPATCH_URL = 'http://127.0.0.1:1';
  assert.equal((await (await act('rebook')).json()).dispatch.state, 'failed');
  assert.equal((await act('dispatch', { captainName: 'Ravi', captainPhone: '1' })).status, 400);
  for (const step of ['dispatch', 'delivered', 'received']) assert.equal((await act(step)).status, 200, step);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'orders.json')))[0].status, 'received', 'saved to disk');

  // CSV: an untouched export changes nothing; a bad row changes nothing at all.
  const csv = await (await get('/api/admin/products.csv')).text();
  assert.equal(parseCsv(csv).length, all.length + 1);
  assert.deepEqual(await (await send('/api/admin/import', csv, 'text/csv')).json(), { rows: all.length, changed: 0 });
  assert.equal((await send('/api/admin/import', 'id,price\r\nsugar-1,55\r\nsalt-1,abc\r\n', 'text/csv')).status, 400);
  assert.notEqual((await product('sugar-1')).price, 55, 'all or nothing');
  assert.deepEqual(await (await send('/api/admin/import', 'id,price,mrp,in_stock\r\nsugar-1,55,60,yes\r\nsalt-1,,,no\r\n', 'text/csv')).json(), { rows: 2, changed: 2 });
  const sugar = await product('sugar-1');
  assert.deepEqual([sugar.price, sugar.mrp, (await product('salt-1')).ok], [55, 60, false]);

  // New product and uploaded photo
  const made = await (await send('/api/admin/products', { brand: 'Sample', name: 'Test Soap', size: '100g', cat: 6, price: 35, stock: '5' })).json();
  assert.equal((await product(made.id)).name, 'Test Soap');
  assert.equal((await send('/api/admin/image/' + made.id, Buffer.from('<svg onload=alert(1)>'), 'image/png')).status, 400, 'only real pictures');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const { image } = await (await send('/api/admin/image/' + made.id, png, 'image/png')).json();
  assert.match(image, /^\/uploads\/own-[a-f0-9-]+\.png$/);
  assert.equal((await get(image)).status, 200);
  assert.equal((await send('/api/admin/products/' + made.id, { image: 'https://www.google.com/search?q=soap' })).status, 400);

  // Search log: counts words, flags what the shop does not have, never stores phone numbers.
  for (const q of ['toor', 'TOOR ', 'dragon fruit', 'call 98765 43210', '__proto__', 'constructor']) assert.equal((await send('/api/search', { q })).status, 200);
  assert.equal(({}).n ?? Object.n, undefined, 'a search term cannot write into built-in objects');
  const { terms } = await (await get('/api/admin/searches')).json();
  assert.equal(terms.find(x => x.term === 'toor').n, 2);
  assert.ok(terms.find(x => x.term === 'toor').found > 0);
  assert.equal(terms.find(x => x.term === 'dragon fruit').found, 0);
  assert.equal(terms.length, 4, 'the two odd words are ordinary searches');

  // Pages and files
  for (const url of ['/', '/shop', '/track', '/admin', '/credits', '/app.js', '/app.css']) assert.equal((await get(url)).status, 200, url);
  assert.equal((await fetch(base + '/counter', { redirect: 'manual' })).headers.get('location'), '/admin');
  for (const url of ['/../config.json', '/data/orders.json', '/uploads/..%2F..%2Forders.png', '/catalog-seed.json', '/server.js']) assert.equal((await get(url)).status, 404, url);
  const home = await (await get('/')).text();
  assert.ok(home.includes('<title>Kolla Butchu Raju Kirana Shop |') && home.includes('data-page="home"') && !/Butchi|Super Market/i.test(home));
  const web = require('./products.json').filter(p => p.photo);
  const credits = await (await get('/credits')).text();
  assert.ok(web.every(p => p.credit?.author && p.credit.lic && credits.includes(p.credit.page)), 'every web photo is credited');

  assert.equal((await send('/api/admin/logout', {})).status, 200);
  assert.equal((await get('/api/admin/orders')).status, 401, 'signed out');

  cookie = '';
  for (let i = 0; i < 10; i++) await send('/api/admin/login', { user: 'owner', pass: 'no' });
  assert.equal((await send('/api/admin/login', { user: 'owner', pass: 'test-pass-123' })).status, 429, 'locked out even with the right password');
});
