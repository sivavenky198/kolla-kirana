// Zero-dependency server: storefront, orders, order tracking, search log and the owner's dashboard (/admin).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { createStore, categories, HttpError, bad, text, whole } = require('./data');
const seo = require('./seo');
const supabase = require('./supabase');
const config = require('./config.json');

// Behind a host's proxy every visitor shows the proxy's address, so the limits would be shared. TRUST_PROXY=1 reads the last X-Forwarded-For entry, which the host's proxy adds.
const clientIp = req => (process.env.TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;

const PUBLIC = {
  '/': 'index.html', '/shop': 'index.html', '/track': 'track.html', '/admin': 'admin.html', '/credits': 'credits.html',
  '/app.js': 'app.js', '/app.css': 'app.css', '/track.js': 'track.js', '/admin.js': 'admin.js', '/admin.css': 'admin.css', '/og.png': 'og.png',
};
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };
const PHOTO_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif' };

const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
// "CC BY-SA 3.0" -> https://creativecommons.org/licenses/by-sa/3.0/
const licenceUrl = lic => {
  const m = lic.match(/^CC (BY(?:-SA)?) (\d\.\d)(?: (\w+))?$/i);
  if (m) return `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}/${m[3] ? m[3] + '/' : ''}`;
  return `https://creativecommons.org/publicdomain/${lic === 'CC0' ? 'zero' : 'mark'}/1.0/`;
};
// The photos saved from Wikimedia keep their credit: staples (products.json) and shared item photos (scripts/art.json).
const credit = (what, { page, author, lic }) => `<li><b>${esc(what)}</b>: <a href="${esc(page)}">source</a> by ${esc(author)}, <a href="${licenceUrl(lic)}">${esc(lic)}</a></li>\n`;
const webCredits = () => [
  ...require('./products.json').filter(p => p.credit).map(p => credit(`${p.en}, ${p.unit}`, p.credit)),
  ...Object.entries(require('./scripts/art.json')).map(([key, a]) => credit(`Item photo: ${key}`, { page: a.page, author: a.author, lic: a.licence })),
].join('');

// Stored status names; the pages show them as Placed, Packing, Packed, On the Way, Delivered, Received.
const ACTIONS = {
  accept: ['new'], ready: ['packing'], rebook: ['ready'], dispatch: ['ready'], delivered: ['out'], received: ['delivered'],
  cancel: ['new', 'packing', 'ready'], paid: ['new', 'packing', 'ready', 'out', 'delivered', 'received'],
};

const phone10 = v => {
  const digits = String(v ?? '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!/^[6-9]\d{9}$/.test(digits)) bad('Enter a 10 digit mobile number.');
  return digits;
};
const ID_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so an order id can be read over the phone
const newId = () => Array.from({ length: 8 }, () => ID_LETTERS[crypto.randomInt(ID_LETTERS.length)]).join('');

// Prices, weights and stock always come from the shop's own list, never from the browser.
function buildOrder(body, find) {
  if (!Array.isArray(body.items) || !body.items.length) bad('Your cart is empty.');
  if (body.items.length > 100) bad('That is over 100 different items. Please send two orders.');
  const qty = new Map();
  for (const line of body.items) {
    if (!find(line?.id) || !Number.isInteger(line.qty) || line.qty < 1) bad('An item in your cart is not available.');
    qty.set(line.id, (qty.get(line.id) || 0) + line.qty);
  }
  const items = [...qty].map(([id, n]) => {
    const p = find(id), label = `${p.brand} ${p.name} ${p.size}`.trim();
    if (!p.ok) bad(`${label} is out of stock. Please remove it.`);
    if (n > 20) bad('At most 20 of one item per order.');
    if (p.stock !== null && n > p.stock) bad(`Only ${p.stock} left of ${label}.`);
    return { id, brand: p.brand, name: p.name, te: p.te, size: p.size, price: p.price, kg: p.kg, cat: categories[p.cat].name, qty: n };
  });
  const pincode = String(body.pincode ?? '').trim();
  if (pincode && !/^[1-9]\d{5}$/.test(pincode)) bad('Check the pincode.');
  if (config.pincodes.length && !config.pincodes.includes(pincode)) bad(`We do not deliver to ${pincode || 'an address without a pincode'} yet.`);
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const fee = config.freeDeliveryAbove > 0 && subtotal >= config.freeDeliveryAbove ? 0 : config.deliveryFee;
  return {
    id: newId(),
    createdAt: new Date().toISOString(),
    status: 'new',
    paid: false,
    payment: body.payment === 'upi' ? 'upi' : 'cod',
    customer: {
      name: text(body.name, 2, 60, 'name'),
      phone: phone10(body.phone),
      address: text(body.address, 10, 300, 'address (house, street, area)'),
      landmark: text(body.landmark ?? '', 0, 100, 'landmark'),
      area: text(body.area ?? '', 0, 60, 'area'),
      pincode,
      note: text(body.note ?? '', 0, 200, 'note'),
    },
    items,
    subtotal,
    deliveryFee: fee,
    total: subtotal + fee,
    weightKg: Math.round(items.reduce((s, i) => s + i.kg * i.qty, 0) * 100) / 100,
    dispatch: null,
  };
}

// The one place that talks to a delivery partner. Rapido publishes no merchant API, so without
// DISPATCH_URL (a partner or aggregator endpoint) the shopkeeper books in the Rapido app.
async function bookRider(order) {
  if (!process.env.DISPATCH_URL) return { state: 'manual' };
  try {
    const res = await fetch(process.env.DISPATCH_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.DISPATCH_KEY || ''}` },
      body: JSON.stringify({
        orderId: order.id,
        pickup: { name: config.name, phone: config.phone, address: config.address },
        drop: order.customer,
        weightKg: order.weightKg,
        amount: order.total,
        prepaid: order.paid,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return { state: 'failed', error: `Partner replied ${res.status}` };
    const data = await res.json().catch(() => ({}));
    return {
      state: 'requested',
      captainName: String(data.captainName || ''),
      captainPhone: String(data.captainPhone || ''),
      trackingUrl: /^https:\/\//.test(data.trackingUrl) ? data.trackingUrl : '',
    };
  } catch (err) {
    return { state: 'failed', error: err.name === 'TimeoutError' ? 'Partner did not reply' : 'Could not reach partner' };
  }
}

// CSV as Excel and Google Sheets write it: quoted cells may hold commas, quotes and line breaks.
function parseCsv(s) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = s.charCodeAt(0) === 0xfeff ? 1 : 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter(r => r.some(x => x.trim()));
}
// A cell starting with = + - @ would run as a formula in a spreadsheet.
const csvCell = v => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const COLUMNS = ['id', 'brand', 'name', 'size', 'category', 'mrp', 'price', 'stock', 'in_stock', 'image'];
const toCsv = list => '﻿' + [COLUMNS.join(','), ...list.map(p =>
  [p.id, p.brand, p.name, p.size, categories[p.cat].name, p.mrp, p.price, p.stock, p.inStock ? 'yes' : 'no', p.image].map(csvCell).join(','))].join('\r\n') + '\r\n';

// Only cells that differ from what the shop has now are applied, so an untouched export changes nothing.
function csvChanges(source, get) {
  const [head, ...rows] = parseCsv(source);
  if (!head) bad('That file is empty.');
  const names = head.map(h => h.trim().toLowerCase());
  if (!names.includes('id')) bad('The first row must have the column names, including "id". Start from Export CSV.');
  const changes = [];
  rows.forEach((cells, i) => {
    const row = Object.fromEntries(names.map((n, c) => [n, String(cells[c] ?? '').trim().replace(/^'(?=[=+\-@])/, '')]));
    const before = get(row.id), body = {};
    for (const [column, key] of [['price', 'price'], ['mrp', 'mrp'], ['stock', 'stock']]) {
      if (!row[column]) continue;
      const v = column === 'stock' && row[column] === '-' ? null : Number(row[column].replace(/[₹,]/g, ''));
      if (v !== null && !Number.isInteger(v)) bad(`Row ${i + 2}: ${column} must be a whole number.`);
      if (!before || v !== before[key]) body[key] = v;
    }
    if (row.in_stock) {
      if (!/^(yes|no|true|false|1|0)$/i.test(row.in_stock)) bad(`Row ${i + 2}: in_stock must be yes or no.`);
      const on = /^(yes|true|1)$/i.test(row.in_stock);
      if (!before || on !== before.inStock) body.inStock = on;
    }
    for (const key of ['image', 'name']) if (row[key] && (!before || row[key] !== before[key])) body[key] = row[key];
    if (!before || Object.keys(body).length) changes.push([row.id, body, i + 2]);
  });
  return { changes, rows: rows.length };
}

const IMAGE_KINDS = [['jpg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['png', b => b.subarray(0, 4).toString('hex') === '89504e47'],
  ['webp', b => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP']];

// With `db` (Supabase) the data lives there and `saved` is what was read at the start; without it, in JSON files in dataDir.
function createApp({ dataDir, user, pass, db = null, saved = {} }) {
  let dirty = false;
  const write = (file, data) => {
    if (db) { dirty = true; return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 1));
    fs.renameSync(file + '.tmp', file);
  };
  // A corrupt file throws here on purpose: starting empty would overwrite real orders.
  const load = (name, empty) => fs.existsSync(path.join(dataDir, name)) ? JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8')) : empty;
  const orders = db ? saved.orders : load('orders.json', []);
  // No prototype: the keys are whatever customers type, "__proto__" included.
  const searches = Object.assign(Object.create(null), db ? saved.searches : load('searches.json', {}));
  const store = createStore(dataDir, write, db ? saved.overrides : undefined);
  const save = () => write(path.join(dataDir, 'orders.json'), orders);

  // What the database holds now, so only what changed is sent and a failed save can be undone.
  const sent = { orders: new Map(orders.map(o => [o.id, JSON.stringify(o)])), products: new Map(store.touched().map(id => [id, JSON.stringify(store.edit(id))])) };
  async function commit() {
    if (!db || !dirty) return;
    dirty = false;
    const newOrders = orders.filter(o => sent.orders.get(o.id) !== JSON.stringify(o));
    const ids = store.touched().filter(id => store.get(id) && sent.products.get(id) !== JSON.stringify(store.edit(id)));
    let orderSaved = false;
    try {
      if (newOrders.length) {
        await db.saveOrders(newOrders);
        orderSaved = true;
        for (const o of newOrders) sent.orders.set(o.id, JSON.stringify(o));
      }
      if (ids.length) {
        await db.saveProducts(ids.map(id => supabase.productRow(store, id)));
        for (const id of ids) sent.products.set(id, JSON.stringify(store.edit(id)));
      }
    } catch (err) {
      if (orderSaved) { dirty = true; return; } // the order is safe; its stock count goes with the next save
      for (const o of newOrders) {
        const i = orders.indexOf(o), was = sent.orders.get(o.id);
        if (was) orders[i] = JSON.parse(was);
        else orders.splice(i, 1);
      }
      for (const id of ids) store.revert(id, sent.products.has(id) ? JSON.parse(sent.products.get(id)) : undefined);
      throw err;
    }
  }
  // Changes run one at a time, so undoing a failed save can never undo someone else's change.
  // shortcut: a rider booking through DISPATCH_URL holds the queue for up to 10 s; book outside it if that is ever used.
  let queue = Promise.resolve();
  const change = fn => {
    const run = queue.then(async () => { const result = await fn(); await commit(); return result; });
    queue = run.catch(() => {});
    return run;
  };

  // shortcut: per-IP counters and sign-ins live in memory, so a restart clears them; one server only.
  const hits = new Map();
  const recent = key => (hits.get(key) || []).filter(t => Date.now() - t < 600000);
  const count = key => hits.set(key, [...recent(key), Date.now()]);
  const block = (key, max) => {
    if (recent(key).length >= max) throw new HttpError(429, 'Too many tries. Wait ten minutes.');
  };

  const hash = s => crypto.createHash('sha256').update(String(s)).digest();
  const same = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));
  const sessions = new Map(); // token -> expiry
  const tokenOf = req => /(?:^|;\s*)kbr_admin=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
  const signedIn = req => (sessions.get(tokenOf(req)) || 0) > Date.now();
  const cookie = (req, value, age) => `kbr_admin=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  const publicView = o => ({
    id: o.id, createdAt: o.createdAt, status: o.status, paid: o.paid, payment: o.payment,
    items: o.items.map(({ brand, name, size, price, qty }) => ({ brand, name, size, price, qty })),
    subtotal: o.subtotal, deliveryFee: o.deliveryFee, total: o.total, dispatch: o.dispatch,
    shopName: config.name, shopPhone: config.phone,
    upiLink: config.upiId && !o.paid && o.status !== 'cancelled'
      ? `upi://pay?${new URLSearchParams({ pa: config.upiId, pn: config.name, am: o.total, cu: 'INR', tn: 'Order ' + o.id })}`
      : '',
  });

  function catalogue() {
    const { name, nameTe, phone, address, hours, deliveryFee, freeDeliveryAbove, deliveryBadge, areas } = config;
    return {
      shop: { name, nameTe, phone, address, hours, deliveryFee, freeDeliveryAbove, deliveryBadge, areas },
      categories,
      // Stock counts stay private: the shop only says whether an item can be ordered.
      products: store.all().filter(p => !p.hidden).map(({ id, card, brand, name, te, aka, size, cat, sub, price, mrp, veg, badge, image, art, ok }) =>
        ({ id, card, brand, name, te, aka, size, cat, sub, price, mrp, veg, badge, image, art: image ? undefined : art, ok })),
    };
  }

  function logSearch(q) {
    const term = String(q ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (term.length < 2 || term.length > 40 || /\d{6}|@/.test(term.replace(/[\s-]/g, ''))) return; // never keep phone numbers or emails
    const t = searches[term] || (searches[term] = { n: 0 });
    t.n++;
    t.found = store.matches(term).length;
    t.last = new Date().toISOString();
    db?.logSearch(term, t.found).catch(() => {}); // never makes a customer wait or see an error
    const terms = Object.keys(searches);
    if (terms.length > 2000) delete searches[terms.sort((a, b) => searches[a].last.localeCompare(searches[b].last))[0]];
    write(path.join(dataDir, 'searches.json'), searches);
  }

  async function act(order, body) {
    const { action } = body;
    if (!Object.hasOwn(ACTIONS, action)) bad('Unknown action.');
    if (!ACTIONS[action].includes(order.status)) throw new HttpError(409, 'This order has already moved on. Refresh.');
    if (action === 'paid') order.paid = true;
    if (action === 'accept') order.status = 'packing';
    if (action === 'delivered') order.status = 'delivered';
    if (action === 'received') order.status = 'received';
    if (action === 'cancel') { order.status = 'cancelled'; store.giveBack(order.items); }
    if (action === 'dispatch') {
      // The captain's details are optional; if one is given, both must be right.
      if (body.captainName || body.captainPhone) {
        const captainName = text(body.captainName, 2, 60, 'captain name');
        order.dispatch = { ...order.dispatch, state: 'picked-up', captainName, captainPhone: phone10(body.captainPhone) };
      }
      order.status = 'out';
    }
    if (action === 'ready' || action === 'rebook') {
      if (order.dispatch?.state === 'booking') throw new HttpError(409, 'Booking is already in progress.');
      order.status = 'ready';
      order.dispatch = { state: 'booking' };
      save();
      const result = await bookRider(order);
      if (order.status === 'ready') order.dispatch = result; // cancelled or sent while we waited: keep that
    }
    save();
    return order;
  }

  const readRaw = (req, max) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, over = false;
    req.on('data', chunk => { size += chunk.length; if (size > max) over = true; else chunks.push(chunk); });
    req.on('end', () => over ? reject(new HttpError(413, 'That is too large.')) : resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
  const readBody = async req => {
    const raw = await readRaw(req, 20000);
    try { return Object(JSON.parse(String(raw) || '{}')); } catch { throw new HttpError(400, 'Bad request.'); }
  };
  const findOrder = id => {
    const order = orders.find(o => o.id === id);
    if (!order) throw new HttpError(404, 'Order not found.');
    return order;
  };

  async function admin(req, res, p) {
    const post = req.method === 'POST';
    let m;
    if (!post && p === '/api/admin/orders') return { orders, shop: { name: config.name, address: config.address, phone: config.phone, maxKgPerTrip: config.maxKgPerTrip }, autoDispatch: Boolean(process.env.DISPATCH_URL) };
    if (!post && p === '/api/admin/products') return { categories, products: store.all() };
    if (!post && p === '/api/admin/searches') return { terms: Object.entries(searches).map(([term, t]) => ({ term, ...t })) };
    if (!post && p === '/api/admin/products.csv') {
      res.setHeader('content-disposition', 'attachment; filename="kirana-products.csv"');
      return { csv: toCsv(store.all()) };
    }
    if (!post) throw new HttpError(404, 'Not found.');
    if (p === '/api/admin/logout') { sessions.delete(tokenOf(req)); res.setHeader('set-cookie', cookie(req, '', 0)); return {}; }
    if (p === '/api/admin/import') {
      if (!String(req.headers['content-type']).startsWith('text/csv')) bad('Send a CSV file.');
      const csv = String(await readRaw(req, 2_000_000));
      return change(() => {
        const { changes, rows } = csvChanges(csv, store.get);
        store.updateMany(changes);
        return { rows, changed: changes.length };
      });
    }
    if ((m = p.match(/^\/api\/admin\/image\/([a-z0-9-]+)$/))) {
      if (!String(req.headers['content-type']).startsWith('image/')) bad('Send a picture.');
      const product = store.get(m[1]);
      if (!product) throw new HttpError(404, 'Product not found.');
      const file = await readRaw(req, 2_000_000);
      const kind = IMAGE_KINDS.find(([, is]) => is(file))?.[0];
      if (!kind) bad('Use a JPG, PNG or WebP picture.');
      const name = `${product.id}-${crypto.randomBytes(3).toString('hex')}.${kind}`;
      return change(async () => {
        if (db) await db.upload(name, file, PHOTO_TYPES[kind]);
        else {
          fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
          fs.writeFileSync(path.join(dataDir, 'uploads', name), file);
        }
        // One photo per product: every pack size of the card shows it.
        store.updateMany(store.all().filter(x => x.card === product.card).map(x => [x.id, { image: '/uploads/' + name }, 0]));
        return { image: '/uploads/' + name };
      });
    }
    if (!String(req.headers['content-type']).startsWith('application/json')) bad('Send JSON.');
    const body = await readBody(req);
    if (p === '/api/admin/products') return change(() => store.add(body));
    if ((m = p.match(/^\/api\/admin\/products\/([a-z0-9-]+)$/))) return change(() => store.update(m[1], body));
    if ((m = p.match(/^\/api\/admin\/orders\/([A-Z0-9]{8})$/))) return change(() => act(findOrder(m[1]), body));
    throw new HttpError(404, 'Not found.');
  }

  async function api(req, res, url) {
    const post = req.method === 'POST';
    const p = url.pathname;
    if (!post && p === '/api/admin/session') return { signedIn: signedIn(req) }; // asked first, so a signed-out page logs no error
    if (p.startsWith('/api/admin/') && p !== '/api/admin/login') {
      if (!signedIn(req)) throw new HttpError(401, 'Please sign in.');
      return admin(req, res, p);
    }
    if (!post && p === '/api/catalog') return catalogue();
    let m = p.match(/^\/api\/orders\/([A-Z0-9]{8})$/);
    if (!post && m) return publicView(findOrder(m[1]));
    if (!post) throw new HttpError(404, 'Not found.');
    // Requiring JSON means another website cannot post here without a CORS preflight, which fails.
    if (!String(req.headers['content-type']).startsWith('application/json')) bad('Send JSON.');
    const ip = clientIp(req), body = await readBody(req);
    if (p === '/api/admin/login') {
      block('login:' + ip, 10); // before comparing, or a locked-out guesser would still learn the right password
      const ok = same(body.user ?? '', user) & same(body.pass ?? '', pass);
      if (!ok) { count('login:' + ip); throw new HttpError(401, 'Wrong username or password.'); }
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + 12 * 3600000);
      res.setHeader('set-cookie', cookie(req, token, 12 * 3600));
      return {};
    }
    if (p === '/api/orders') {
      block('order:' + ip, 10);
      const order = await change(() => {
        const order = buildOrder(body, store.get);
        count('order:' + ip); // only accepted orders count, so typos never lock a customer out
        store.take(order.items);
        orders.push(order);
        save();
        return order;
      });
      return { id: order.id, total: order.total, subtotal: order.subtotal, deliveryFee: order.deliveryFee, items: publicView(order).items };
    }
    if (p === '/api/track') {
      block('track:' + ip, 20);
      count('track:' + ip);
      const phone = phone10(body.phone);
      // A phone number is not a password, so it shows only how far each order has got, never what was in it.
      return { orders: orders.filter(o => o.customer.phone === phone).slice(-5).reverse().map(o => ({ createdAt: o.createdAt, status: o.status, ref: o.id.slice(0, 3) })) };
    }
    if (p === '/api/search') {
      block('search:' + ip, 120);
      count('search:' + ip);
      logSearch(body.q);
      return {};
    }
    throw new HttpError(404, 'Not found.');
  }

  return http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; frame-ancestors 'none'");
    const send = (status, type, body) => {
      const image = type.startsWith('image/');
      // Photos may be cached for an hour; everything else carries live or personal data.
      const zip = body.length > 2048 && !image && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      res.writeHead(status, { 'content-type': image ? type : type + '; charset=utf-8', 'cache-control': image ? 'max-age=3600' : 'no-store', ...(zip && { 'content-encoding': 'gzip', vary: 'accept-encoding' }) });
      res.end(zip ? zlib.gzipSync(body) : body);
    };
    const sendFile = (type, file) => fs.existsSync(file) ? send(200, type, fs.readFileSync(file)) : send(404, 'text/plain', 'Not found');
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) {
        const result = await api(req, res, url);
        return result.csv ? send(200, 'text/csv', result.csv) : send(200, 'application/json', JSON.stringify(result));
      }
      const photo = url.pathname.match(/^\/(img|images\/products|uploads)\/([a-z0-9-]+)\.(jpg|jpeg|png|webp|avif|gif)$/);
      if (photo && photo[1] === 'uploads' && db) { res.writeHead(302, { location: db.photoUrl(`${photo[2]}.${photo[3]}`) }); return res.end(); }
      if (photo) return sendFile(PHOTO_TYPES[photo[3]], path.join(photo[1] === 'uploads' ? path.join(dataDir, 'uploads') : path.join(__dirname, 'public', photo[1]), `${photo[2]}.${photo[3]}`));
      const site = seo.siteUrl(process.env), own = site || `http://${req.headers.host}`;
      if (url.pathname === '/robots.txt') return send(200, 'text/plain', seo.robots(own));
      if (url.pathname === '/sitemap.xml') return send(200, 'application/xml', seo.sitemap(own));
      if (url.pathname === '/counter') { res.writeHead(301, { location: '/admin' }); return res.end(); }
      const file = Object.hasOwn(PUBLIC, url.pathname) && PUBLIC[url.pathname];
      const tidy = url.pathname.toLowerCase().replace(/(.)\/+$/, '$1'); // "/Admin/" means /admin
      if (!file && tidy !== url.pathname && Object.hasOwn(PUBLIC, tidy)) { res.writeHead(301, { location: tidy + url.search }); return res.end(); }
      if (!file) return send(404, 'text/html', '<h1>Page not found</h1><a href="/">Back to the shop</a>');
      let body = fs.readFileSync(path.join(__dirname, 'public', file));
      if (file === 'credits.html') body = String(body).replace('</ul>', () => webCredits() + '</ul>');
      if (file === 'index.html') body = String(body).replace('<!--head-->', () => seo.seoHead(site, url.pathname, process.env.GOOGLE_SITE_VERIFICATION)).replace('__PAGE__', url.pathname === '/shop' ? 'shop' : 'home');
      send(200, TYPES[path.extname(file)], body);
    } catch (err) {
      if (!err.status) console.error(err);
      send(err.status || 500, 'application/json', JSON.stringify({ error: err.status ? err.message : 'Something went wrong.' }));
    }
  });
}

module.exports = { createApp, buildOrder, parseCsv };

if (require.main === module) {
  const live = process.env.NODE_ENV === 'production';
  const user = process.env.ADMIN_USER || (live ? '' : 'admin');
  const pass = process.env.ADMIN_PASS || (live ? '' : crypto.randomBytes(9).toString('base64url'));
  if (!user || pass.length < 8) {
    console.error('Set ADMIN_USER and ADMIN_PASS (8 characters or more) before starting in production.');
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 4600;
  const host = process.env.HOST || (live ? '0.0.0.0' : '127.0.0.1');
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
  (async () => {
    const db = supabase.fromEnv();
    // A free Render server forgets its files on every restart, so starting there without a database would lose orders.
    if (process.env.RENDER && !db) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Render, then deploy again.');
    const saved = db ? await db.load().catch(e => { throw new Error(`${e.message} Check the two Supabase values and that supabase/schema.sql has been run.`); }) : {};
    if (saved.empty) { // a new database: fill the products table so it can be read in Supabase
      const store = createStore(dataDir, () => {});
      await db.saveProducts(store.all().map(p => supabase.productRow(store, p.id)));
    }
    createApp({ dataDir, user, pass, db, saved }).listen(port, host, () => {
      console.log(`Shop:  http://localhost:${port}/`);
      console.log(`Admin: http://localhost:${port}/admin   ${process.env.ADMIN_PASS ? '(sign in with ADMIN_USER / ADMIN_PASS)' : `user ${user}, password ${pass}`}`);
      console.log(`Data:  ${db ? 'Supabase' : dataDir}`);
      console.log(`Rider booking: ${process.env.DISPATCH_URL ? 'sends to ' + process.env.DISPATCH_URL : 'manual, in the Rapido app'}`);
    });
  })().catch(e => { console.error(e.message); process.exit(1); });
}
