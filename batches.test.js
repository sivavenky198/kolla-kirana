// Guards hand-pasted product batches: a wrong barcode, a repeated id or a mistyped "replaces" would slip through silently.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');

test('product batches are well formed', () => {
  const brands = require('./brands.json');
  const known = new Set((brands.sections || brands).flatMap(s => s.groups).flatMap(g => g.items).map(i => i.id));
  const ids = new Set();
  const read = file => JSON.parse(fs.readFileSync('batches/' + file));
  const all = fs.readdirSync('batches').flatMap(f => (read(f).subcategories || [read(f)]).flatMap(g => g.products));
  for (const p of all) {
    assert(!ids.has(p.id), 'repeated id ' + p.id); ids.add(p.id);
    const d = [...p.ean13].map(Number);
    assert(d.length === 13 && (10 - d.slice(0, 12).reduce((s, n, i) => s + n * (i % 2 ? 3 : 1), 0) % 10) % 10 === d[12], 'bad barcode ' + p.id);
    assert(!p.replaces || known.has(p.replaces), 'unknown listing ' + p.replaces);
    assert(p.grams >= 0 && p.brand && p.name && p.pack, 'missing field ' + p.id);
  }
});

test('master catalogue ids are unique and barcodes valid', () => {
  const m = require('./Vizag_Store_MASTER_Catalog_For_Claude.json');
  const all = [...m.categories.flatMap(c => c.subcategories.flatMap(s => s.items)), ...m.verified_ean13_skus];
  assert.strictEqual(new Set(all.map(i => i.id)).size, all.length, 'repeated id');
  assert(all.every(i => /^[a-z0-9-]+$/.test(i.id)), 'unsafe id');
  for (const k of m.verified_ean13_skus) {
    const d = [...k.ean13].map(Number);
    assert(d.length === 13 && (10 - d.slice(0, 12).reduce((s, n, i) => s + n * (i % 2 ? 3 : 1), 0) % 10) % 10 === d[12], 'bad barcode ' + k.id);
  }
});
