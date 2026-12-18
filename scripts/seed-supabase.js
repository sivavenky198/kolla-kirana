// Puts every product, price and stock count into Supabase:  npm run seed
// Safe to run again (after a catalogue update): the owner's own changes are kept.
const os = require('os');
const { createStore } = require('../data');
const { fromEnv, productRow } = require('../supabase');

(async () => {
  const db = fromEnv();
  if (!db) throw new Error('Put SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env first (see .env.example).');
  const store = createStore(os.tmpdir(), () => {}, (await db.load()).overrides);
  const rows = store.all().map(p => productRow(store, p.id));
  await db.saveProducts(rows);
  console.log(`Sent ${rows.length} products to Supabase.`);
})().catch(e => { console.error(e.message); process.exit(1); });
