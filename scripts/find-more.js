// Second look for pack photos: Open Beauty Facts, Open Products Facts and Wikimedia Commons.
// Finds are candidates only (scripts/more-photos.json): look at each before using it.  node scripts/find-more.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const seed = JSON.parse(fs.readFileSync(path.join(root, 'catalog-seed.json'), 'utf8'));
const OUT = path.join(__dirname, 'more-photos.json');
const found = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Wikimedia answers 429 with the number of seconds to wait; asking again sooner only makes it longer.
const get = async url => {
  for (let tries = 1; ; tries++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'KiranaCatalog/1.0 (local shop catalogue script)' }, signal: AbortSignal.timeout(30000) });
    if (res.status !== 429 || tries === 6) return res;
    await sleep((Number(res.headers.get('retry-after')) || 30) * 1000 + 1000);
  }
};
const words = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ'’]/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 2).map(w => w.replace(/s$/, ''));
const NOISE = new Set(['fresh', 'pure', 'pouch', 'pack', 'the', 'and', 'classic', 'original', 'premium', 'regular']);
const plain = brand => brand.replace(/\(.*?\)/g, '').split('/')[0].trim();

const cards = [...new Map(seed.products.filter(p => p.brand && !p.image && !/loose|local/i.test(p.brand)).map(p => [p.card, p])).values()];
const fits = (card, title) => {
  const own = words(plain(card.brand)), want = words(card.name).filter(w => !own.includes(w) && !NOISE.has(w)), have = words(title);
  return own.some(w => have.includes(w)) && want.length > 0 && want.filter(w => have.includes(w)).length / want.length >= 0.6;
};

async function save(card, url, source) {
  if (found[card.card]) return;
  const res = await get(url).catch(() => null);
  if (!res?.ok || !res.headers.get('content-type')?.startsWith('image/jpeg') || !/^[a-z0-9-]+$/.test(card.card)) return;
  fs.writeFileSync(path.join(root, 'public/images/products', `m-${card.card}.jpg`), Buffer.from(await res.arrayBuffer()));
  found[card.card] = { path: `/images/products/m-${card.card}.jpg`, ...source };
  fs.writeFileSync(OUT, JSON.stringify(found, null, 1) + '\n');
}

async function facts(site) {
  for (const brand of new Set(cards.map(c => c.brand))) {
    await sleep(6500); // these sites allow about 10 searches a minute
    const url = `https://world.${site}.org/cgi/search.pl?search_terms=${encodeURIComponent(plain(brand))}&search_simple=1&action=process&json=1&page_size=100&fields=product_name,brands,image_front_url`;
    const hits = await get(url).then(r => r.ok ? r.json() : {}).then(d => d.products || []).catch(() => []);
    for (const card of cards.filter(c => c.brand === brand)) {
      const hit = hits.find(h => h.image_front_url && fits(card, `${h.brands} ${h.product_name}`));
      if (hit) await save(card, hit.image_front_url, { source: site });
    }
  }
  console.log(site, 'done');
}

async function commons() {
  for (const card of cards) {
    await sleep(2000);
    const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=500&gsrsearch='
      + encodeURIComponent(`${plain(card.brand)} ${card.name}`);
    const pages = await get(url).then(r => r.ok ? r.json() : {}).then(d => Object.values(d.query?.pages || {})).catch(() => []);
    const hit = pages.find(p => p.imageinfo?.[0]?.mime === 'image/jpeg' && fits(card, p.title));
    if (!hit) continue;
    const info = hit.imageinfo[0], meta = info.extmetadata || {};
    await save(card, info.thumburl, { source: 'commons', page: info.descriptionurl, author: String(meta.Artist?.value || 'unknown').replace(/<[^>]*>/g, '').trim(), licence: meta.LicenseShortName?.value || '' });
  }
  console.log('commons done');
}

console.log(cards.length, 'cards to look for');
// "node scripts/find-more.js facts" or "commons" runs one half.
const only = process.argv[2];
Promise.all([...(only === 'commons' ? [] : [facts('openbeautyfacts'), facts('openproductsfacts')]), ...(only === 'facts' ? [] : [commons()])]).then(() => console.log('found', Object.keys(found).length));
