// npm run build: nothing needs compiling, so this checks the project is fit to go live, and writes the list of
// products that still need a photo (public/missing-images-report.csv).
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const problems = [];
const need = (ok, message) => { if (!ok) problems.push(message); };

const seed = JSON.parse(read('catalog-seed.json'));
need(new Set(seed.products.map(p => p.id)).size === seed.products.length, 'catalog-seed.json repeats a product id');
for (const p of seed.products) {
  need(p.price > 0 && p.mrp >= p.price && seed.categories[p.cat] && p.name && p.size, 'incomplete product ' + p.id);
  for (const src of [p.image, p.art]) need(!src || (src.startsWith('/') && fs.existsSync(path.join(root, 'public', src))), `${p.id}: picture ${src} is not saved in public/`);
  need(p.image || p.art, `${p.id} would show an empty tile`);
}

const shipped = ['server.js', 'data.js', 'seo.js', 'supabase.js', 'config.json', ...['index.html', 'app.js', 'app.css', 'track.html', 'track.js', 'admin.html', 'admin.js', 'admin.css', 'credits.html'].map(f => 'public/' + f)];
for (const f of shipped) {
  const text = read(f);
  need(!/butchi|super market/i.test(text), `${f} has the old shop name`);
  need(!/https?:\/\/(localhost|127\.0\.0\.1)(?!:\$\{port\})/.test(text), `${f} links to localhost`);
  if (f.endsWith('.js')) try { new vm.Script(text, { filename: f }); } catch (e) { problems.push(`${f}: ${e.message}`); }
}

// Cards (all pack sizes of one product) without a photo of their own pack: the owner's to-do list.
const cards = new Map();
for (const p of seed.products) if (!cards.has(p.card) || (p.image && !cards.get(p.card).image)) cards.set(p.card, p);
const cell = v => /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
const rows = [...cards.values()].flatMap(p => {
  const status = !p.image ? (p.brand ? 'shared item photo with brand label' : 'shared item photo') : !p.brand ? 'general photo of this item, not your stock' : '';
  return status ? [[p.id, p.brand, p.name, seed.categories[p.cat].name, status]] : [];
});
const branded = [...cards.values()].filter(p => p.brand);
fs.writeFileSync(path.join(root, 'public', 'missing-images-report.csv'), '\ufeff' + [['id', 'brand', 'product_name', 'category', 'current_status'], ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n');
console.log(`Photos: ${branded.filter(p => p.image).length} of ${branded.length} branded cards show their own pack, ${branded.filter(p => !p.image).length} a labelled item photo; ${cards.size - branded.length} loose staples.`);

// Start the real server on a spare port with an empty data folder and open every page once.
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kirana-check-'));
  const server = require('../server').createApp({ dataDir: dir, user: 'check', pass: 'check-only-pass' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const url of ['/', '/shop', '/track', '/admin', '/credits', '/app.js', '/app.css', '/track.js', '/admin.js', '/admin.css', '/og.png', '/api/catalog', '/robots.txt', '/sitemap.xml']) {
    const res = await fetch(base + url);
    need(res.status === 200, `${url} answered ${res.status}`);
  }
  server.close();
  server.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true });
  if (problems.length) {
    console.error(problems.slice(0, 30).join('\n'));
    console.error(`Build failed: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log(`Build OK: ${seed.products.length} items on ${cards.size} cards; ${rows.length} cards listed in public/missing-images-report.csv.`);
})();
