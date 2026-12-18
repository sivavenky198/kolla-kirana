// Looks for a front photo for every branded card without one, on Open Food / Beauty / Products Facts.
// One search per brand, matched here against the product name. Finds are NOT trusted: look at them, and put a wrong
// card id in "rejected" in scripts/image-audit.json.  node scripts/make-seed.js && node scripts/find-photos.js && node scripts/make-seed.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const seed = JSON.parse(fs.readFileSync(path.join(root, 'catalog-seed.json'), 'utf8'));
const AUDIT = path.join(__dirname, 'image-audit.json');
const audit = fs.existsSync(AUDIT) ? JSON.parse(fs.readFileSync(AUDIT, 'utf8')) : { found: {}, matched: {}, rejected: [] };

const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = url => fetch(url, { headers: { 'User-Agent': 'KiranaCatalog/1.0' }, signal: AbortSignal.timeout(40000) });
const words = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ'’]/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 2).map(w => w.replace(/s$/, ''));
const NOISE = new Set(['fresh', 'pure', 'pouch', 'pack', 'the', 'and', 'classic', 'original', 'premium', 'regular']);

// Food uses the newer search service (the old one often answers 503). The other two sites only have the old one.
async function search(site, brand) {
  const food = site === 'openfoodfacts';
  const url = food ? `https://search.openfoodfacts.org/search?q=${encodeURIComponent(brand)}&page_size=100&fields=product_name,brands,image_front_url`
    : `https://world.${site}.org/cgi/search.pl?search_terms=${encodeURIComponent(brand)}&search_simple=1&action=process&json=1&page_size=100&fields=product_name,brands,image_front_url`;
  for (let tries = 1; ; tries++) {
    await sleep(food ? 1500 : 6500); // the old search allows about 10 requests a minute
    const res = await get(url).catch(() => null);
    if (res?.ok) { const data = await res.json().catch(() => ({})); return data.hits || data.products || []; }
    if (tries === 3) { console.error(`no answer: ${site} ${brand}`); return []; }
    await sleep(8000);
  }
}

(async () => {
  const todo = new Map();
  for (const p of seed.products) if (p.brand && !p.image && !/loose|local/i.test(p.brand)) todo.set(p.card, p);
  const byBrand = new Map();
  for (const p of todo.values()) byBrand.set(p.brand, [...(byBrand.get(p.brand) || []), p]);
  console.log(`${todo.size} cards, ${byBrand.size} brands`);

  let n = 0, saved = 0;
  for (const [brand, cards] of byBrand) {
    const plain = brand.replace(/\(.*?\)/g, '').split('/')[0].trim();
    const own = words(plain);
    const nonFood = cards[0].cat >= 6;
    const sites = nonFood ? [cards[0].cat === 6 ? 'openbeautyfacts' : 'openproductsfacts', cards[0].cat === 6 ? 'openproductsfacts' : 'openbeautyfacts'] : ['openfoodfacts'];
    let open = cards.filter(c => !audit.found[c.card]);
    for (const site of sites) {
      if (!open.length) break;
      const hits = (await search(site, plain)).filter(h => h.image_front_url && own.some(w => words(h.brands?.length ? h.brands : h.product_name).includes(w)));
      for (const card of open) {
        const want = words(card.name).filter(w => !own.includes(w) && !NOISE.has(w));
        if (!want.length) continue;
        const best = hits.map(h => { const have = words(h.product_name); return { h, score: want.filter(w => have.includes(w)).length / want.length, extra: have.length }; })
          .filter(x => x.score >= 0.6).sort((a, b) => b.score - a.score || a.extra - b.extra)[0];
        if (!best) continue;
        const res = await get(best.h.image_front_url).catch(() => null);
        if (!res?.ok || !res.headers.get('content-type')?.startsWith('image/jpeg') || !/^[a-z0-9-]+$/.test(card.card)) continue;
        fs.writeFileSync(path.join(root, 'public', 'images', 'products', `s-${card.card}.jpg`), Buffer.from(await res.arrayBuffer()));
        audit.found[card.card] = `/images/products/s-${card.card}.jpg`;
        audit.matched[card.card] = `${card.brand}: ${card.name} <- ${site} "${best.h.product_name}" (${best.h.brands})`;
        saved++;
      }
      open = cards.filter(c => !audit.found[c.card]);
      fs.writeFileSync(AUDIT, JSON.stringify(audit, null, 1));
    }
    console.log(`${++n}/${byBrand.size} ${brand}: saved ${saved} so far`);
  }
  console.log('done, saved', saved);
})();
