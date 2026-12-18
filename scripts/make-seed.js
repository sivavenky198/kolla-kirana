// Writes catalog-seed.json: the one product list the whole site starts from. The owner's changes are stored apart, in
// DATA_DIR, so running this again (or redeploying) never wipes them.  node scripts/make-seed.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const json = (f, other) => fs.existsSync(path.join(root, f)) ? JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')) : other;
const PRICES = require('./prices');
const master = json('Vizag_Store_MASTER_Catalog_For_Claude.json'), sheet = json('brands.json'), generic = json('products.json');
const photos = json('photos.json', {});
// found: {skuId or card id: file} from scripts/find-photos.js; rejected: ids whose picture was looked at and refused.
const audit = json('scripts/image-audit.json', { found: {}, rejected: [] });
const rejected = new Set(audit.rejected);

const ICONS = ['🥛', '🌾', '🛢️', '🌶️', '☕', '🍪', '🧴', '🧹'];
const categories = master.categories.map((c, i) => ({ name: c.name, icon: ICONS[i] }));
const groupAt = new Map(); // group name -> category index
master.categories.forEach((c, i) => c.subcategories.forEach(s => groupAt.set(s.name, i)));

const EXT = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'];
const file = (dir, name) => { const e = EXT.find(x => fs.existsSync(path.join(root, 'public', dir, `${name}.${x}`))); return e ? `/${dir}/${name}.${e}` : ''; };
const local = url => !url ? '' : url.startsWith('/') ? url : file('images/products', 'w-' + crypto.createHash('sha1').update(url).digest('hex').slice(0, 12));
const kgOf = size => {
  const m = /(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i.exec(size);
  if (m) return (m[1] ? Number(m[1]) : 1) * Number(m[2]) / (['g', 'ml'].includes(m[3].toLowerCase()) ? 1000 : 1);
  const eggs = /^(\d+)s\b/.exec(size);
  return eggs ? Number(eggs[1]) * 0.06 : 0.3;
};
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const products = [];
const add = p => {
  if (rejected.has(p.id) || rejected.has(p.card)) p.image = '';
  products.push({ id: p.id, card: p.card, brand: p.brand, name: p.name, te: p.te || '', aka: p.aka || '', size: p.size, kg: kgOf(p.size), cat: p.cat, sub: p.sub,
    price: p.price, mrp: p.price, veg: p.veg, badge: p.badge || '', image: p.image || '', art: p.art || '' });
};

// Barcode products: one card per product family, its pack sizes together.
const checked = new Map(), replaced = new Set();
for (const f of fs.readdirSync(path.join(root, 'batches'))) {
  const b = json(path.join('batches', f));
  for (const g of b.subcategories || [b]) for (const p of g.products) { checked.set(p.id, p); for (const r of p.replaces || []) replaced.add(r); }
}
const grams = s => kgOf(s) * 1000;
const barcodes = [...master.verified_ean13_skus].sort((a, b) => grams(a.pack_size) - grams(b.pack_size));
for (const k of barcodes) {
  const known = checked.get(k.id);
  const price = PRICES.barcode[k.id];
  if (!price) throw new Error('no price for ' + k.id);
  // image_url null: the barcode's own photo showed a different product.
  const image = known?.image_url === null ? local(audit.found[k.id]) : local(photos[known?.pack_shot]) || file('images/products', k.id) || local(known?.image_url);
  add({ id: k.id, card: slug(known?.family || k.id), brand: known?.brand || k.brand, name: known?.name || k.name, size: k.pack_size, cat: groupAt.get(k.subcategory), sub: k.subcategory,
    price, veg: k.veg ? 1 : 2, badge: k.badge, image });
}

// Loose and local goods may borrow the everyday photo of the same staple; branded packs never do.
const STAPLE = [[/vadiyalu/i, 'vadiyalu-200'], [/toor|kandipappu/i, 'toor-1'], [/minapa|urad/i, 'urad-500'], [/kabuli/i, 'kabuli-500'], [/kala chana/i, 'chana-black-500'], [/pesalu|moong/i, 'moong-whole-500'],
  [/verusenaga|groundnut/i, 'peanut-500'], [/putnalu/i, 'putnalu-500'], [/sago/i, 'sago-250'], [/borugulu/i, 'puffed-200'], [/atukulu/i, 'poha-500'], [/idli rava/i, 'rava-idli-500'],
  [/ragi/i, 'ragulu-500'], [/jowar|jonnalu/i, 'jonnalu-500'], [/korralu/i, 'korralu-500'], [/rice/i, 'rice-raw-5'], [/sugar/i, 'sugar-1'], [/jaggery powder/i, 'jaggery-powder-500'],
  [/jaggery|bellam/i, 'bellam-anakapalle-1'], [/salt|uppu/i, 'salt-crystal-1'], [/chili|mirchi/i, 'chilli-dry-250'], [/avalu|mustard/i, 'aavalu-100'], [/jeelakarra|cumin/i, 'jeera-100'],
  [/lavangam|cloves/i, 'lavangalu-50'], [/elachi|cardamom/i, 'yelakulu-20'], [/chintapandu|tamarind/i, 'tamarind-500'], [/cashew/i, 'cashew-250'], [/egg/i, 'eggs-6'],
  [/bread/i, 'bread-400'], [/mixture/i, 'mixture-250'], [/murukku|chegodilu/i, 'murukulu-250'], [/wicks/i, 'vattulu-1'], [/camphor/i, 'karpuram-50'],
  [/deepam/i, 'deepam-oil-500'], [/phool broom/i, 'broom-1'], [/kobbari broom/i, 'stick-broom-1'], [/phenyl/i, 'phenyl-1']];
const staplePhoto = id => { const g = generic.find(p => p.id === id); return g ? file('img', g.id) || local(g.photo) : ''; };

// Branded products: one card per brand and product, from the supplier sheet.
for (const section of sheet) for (const g of section.groups) {
  const cat = groupAt.get(g.name);
  if (cat === undefined) throw new Error('unknown group ' + g.name);
  const rules = PRICES.groups[g.id];
  if (!rules) throw new Error('no prices for ' + g.id);
  const groupSizes = rules[0].s || g.skus.map(s => s.replace(/ (Tray|Pouch|Bag|Pack|Box)$/i, ''));
  for (const item of g.items) {
    if (replaced.has(item.id)) continue;
    const title = `${item.brand} ${item.product}`;
    const rule = rules.find(r => Array.isArray(r) && r[0].test(title));
    const [, prices, sizes = groupSizes] = rule;
    const loose = /loose|local|agency|anakapalle|telugu foods/i.test(item.brand);
    const image = local(photos[item.id]) || local(audit.found[item.id]);
    const art = loose ? staplePhoto(STAPLE.find(([re]) => re.test(item.product))?.[1]) : '';
    const nonVeg = /^Eggs/.test(g.name) || /chicken (nuggets|salami)/i.test(item.product);
    prices.forEach((price, i) => {
      if (price === null || price === undefined) return;
      add({ id: `${item.id}-${i}`, card: item.id, brand: item.brand, name: item.product, size: sizes[i], cat, sub: g.name, price, veg: cat < 6 ? (nonVeg ? 2 : 1) : 0, image, art });
    });
  }
}

// The shop's everyday staples (no brand), with their Telugu names.
const OLD_CAT = { 'Dairy and eggs': 0, 'Rice and flour': 1, Pappulu: 1, Millets: 1, 'Sugar and jaggery': 1, 'Oil and ghee': 2, Masala: 3, 'Pickles and ready mix': 3, 'Tea and drinks': 4, Snacks: 5, 'Dry fruits': 5, 'Personal care': 6, Pooja: 7, Cleaning: 7 };
for (const p of generic) {
  const cat = OLD_CAT[p.cat];
  if (cat === undefined) throw new Error('no category for ' + p.cat);
  add({ id: p.id, card: 'staple-' + slug(p.en), brand: '', name: p.en, te: p.te, aka: p.aka, size: p.unit, cat, sub: 'Loose & everyday staples', price: p.price,
    veg: cat < 6 ? (/egg/i.test(p.en) ? 2 : 1) : 0, image: file('img', p.id) || local(p.photo) });
}

// The same product listed twice (a barcode entry and a supplier-sheet entry): one card stays and takes the photo.
for (const [gone, keep] of Object.entries(json('scripts/duplicates.json', {}))) {
  const from = products.filter(p => p.card === gone), to = products.filter(p => p.card === keep);
  if (!from.length || !to.length) throw new Error(`duplicates.json: no such card ${from.length ? keep : gone}`);
  const image = to.find(p => p.image)?.image || from.find(p => p.image)?.image || '';
  for (const p of to) p.image = image;
  // Two supplier entries may list different packs, so those move across; a barcode pack is already covered by the card that stays.
  if (/^g\d\d-/.test(gone)) for (const p of from) Object.assign(p, { card: keep, cat: to[0].cat, sub: to[0].sub, veg: to[0].veg, image });
  else for (const p of from) products.splice(products.indexOf(p), 1);
}

// No empty tiles: a product without a photo of its own pack shows a photo of that kind of item (art), and the shop labels it with the brand.
const ART_RULES = require('./art-rules'), artPhotos = json('scripts/art.json', {});
const stapleImage = new Map(products.filter(p => p.card.startsWith('staple-') && p.image).map(p => [p.card.slice(7), p.image]));
const artFor = key => !key ? '' : key.startsWith('=') ? stapleImage.get(key.slice(1)) || '' : artPhotos[key]?.image || '';
const BY_CATEGORY = ['=milk', '=sona-masoori-rice', '=groundnut-oil', '=red-chilli-powder', '=tea-powder', '=biscuits', '=bath-soap', '=washing-powder'];
const unmatched = new Map();
for (const p of products) {
  if (p.image || p.art) continue;
  // The product's own name decides; the group name is only asked when the name says nothing ("Refined | Sunflower Oil").
  const rule = ART_RULES.find(([, re]) => re.test(p.name)) || ART_RULES.find(([, re]) => re.test(`${p.name} | ${p.sub}`));
  p.art = artFor(rule?.[0]);
  if (!p.art) { p.art = artFor(BY_CATEGORY[p.cat]); unmatched.set(p.card, `${p.name} -> ${rule?.[0] || 'no rule'}`); }
}
if (process.argv.includes('--art')) console.log([...unmatched.values()].join('\n'));

const ids = new Set(products.map(p => p.id));
if (ids.size !== products.length) throw new Error('repeated product id');
fs.writeFileSync(path.join(root, 'catalog-seed.json'), '{"categories":' + JSON.stringify(categories) + ',\n"products":[\n' + products.map(p => JSON.stringify(p)).join(',\n') + '\n]}\n');
const cards = new Set(products.map(p => p.card)), pictured = new Set(products.filter(p => p.image).map(p => p.card));
console.log(`catalog-seed.json: ${products.length} items on ${cards.size} cards, ${pictured.size} with their own photo, ${unmatched.size} on a category stand-in`);
