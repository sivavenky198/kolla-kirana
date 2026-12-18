// The permanent copy in Supabase (free Postgres + Storage), over its REST API with the secret key. No client library.
// Tables and the photo bucket: supabase/schema.sql.
const { categories, HttpError } = require('./data');
const BUCKET = 'product-photos';

function createDb(url, key) {
  const base = url.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  // New "sb_secret_" keys go in the apikey header only; the older service_role keys (JWTs) are sent as a bearer token too.
  const auth = { apikey: key, ...(key.startsWith('eyJ') && { authorization: `Bearer ${key}` }) };
  async function call(path, { headers, ...rest } = {}) {
    const fail = why => {
      console.error(`Supabase ${path.split('?')[0]}: ${why}`);
      throw new HttpError(503, 'Could not save or read just now. Please try again in a minute.');
    };
    let res;
    try { res = await fetch(base + path, { ...rest, headers: { ...auth, ...headers }, signal: AbortSignal.timeout(15000) }); } catch (e) { fail(e.message); }
    if (!res.ok) fail(`${res.status} ${(await res.text()).slice(0, 300)}`);
    return res;
  }
  // Supabase returns at most 1000 rows at a time, so ask until a page comes back empty.
  async function read(query, max = Infinity) {
    const rows = [];
    while (rows.length < max) {
      const page = await (await call(`/rest/v1/${query}&limit=1000&offset=${rows.length}`)).json();
      if (!page.length) break;
      rows.push(...page);
    }
    return rows;
  }
  // Rows with an existing id are replaced, so every row must carry every column.
  async function save(table, rows) {
    for (let i = 0; i < rows.length; i += 500) {
      await call(`/rest/v1/${table}`, { method: 'POST', headers: { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(i, i + 500)) });
    }
  }

  return {
    async load() {
      const [products, orders, logs] = await Promise.all([
        read('products?select=id,edited,added&order=id'),
        read('orders?select=details&order=created_at,id'),
        read('search_logs?select=query,results_count,created_at&order=id.desc', 20000), // shortcut: insights cover the newest 20,000 searches
      ]);
      const searches = Object.create(null); // keys are what customers typed
      for (const l of logs) (searches[l.query] ||= { n: 0, found: l.results_count, last: new Date(l.created_at).toISOString() }).n++; // newest first
      return {
        empty: !products.length,
        orders: orders.map(r => r.details),
        overrides: { patch: Object.fromEntries(products.filter(r => r.edited).map(r => [r.id, r.edited])), added: products.filter(r => r.added).map(r => r.added) },
        searches,
      };
    },
    saveProducts: rows => save('products', rows),
    saveOrders: orders => save('orders', orders.map(orderRow)),
    logSearch: (query, found) => save('search_logs', [{ query, results_count: found }]),
    upload: (name, bytes, type) => call(`/storage/v1/object/${BUCKET}/${name}`, { method: 'POST', headers: { 'content-type': type }, body: bytes }),
    photoUrl: name => `${base}/storage/v1/object/public/${BUCKET}/${name}`,
  };
}

const orderRow = o => ({
  id: o.id,
  customer_name: o.customer.name,
  phone: o.customer.phone,
  address: [o.customer.address, o.customer.landmark, o.customer.area, o.customer.pincode].filter(Boolean).join(', '),
  notes: o.customer.note,
  items: o.items,
  total_inr: o.total,
  status: o.status,
  created_at: o.createdAt,
  updated_at: new Date().toISOString(),
  details: o,
});

// The readable columns show the product as it is now; `edited` and `added` are what the shop reads back.
function productRow(store, id) {
  const p = store.get(id), { edited, added } = store.edit(id);
  return {
    id, card: p.card, brand: p.brand, name: p.name, category: categories[p.cat].name, subcategory: p.sub, pack_size: p.size,
    mrp: edited?.mrp ?? null, selling_price: p.price, stock_qty: p.stock, in_stock: p.inStock, image_url: p.image, veg: p.veg, hidden: p.hidden,
    edited, added,
  };
}

// Both variables, or neither (then the shop keeps JSON files on this computer).
function fromEnv(env = process.env) {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = env;
  if (!url && !key) return null;
  if (!url || !key) throw new Error('Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or neither.');
  return createDb(url.trim(), key.trim());
}

module.exports = { createDb, fromEnv, productRow };
