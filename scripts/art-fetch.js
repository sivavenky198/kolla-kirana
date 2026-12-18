// Shared item photos: the lead picture of the Wikipedia article about the item, with its author and licence (shown on /credits).
//   node scripts/art-fetch.js                        a candidate for every item that has none yet, to look at
//   node scripts/art-fetch.js pick curd ghee=1 ...   keep a candidate (the first, or the numbered one)
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (f, other) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : other;
const CHOSEN = path.join(__dirname, 'art.json'), CAND = path.join(__dirname, 'art-candidates.json');
const chosen = read(CHOSEN, {}), cand = read(CAND, {});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const strip = v => String(v || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

// Item key (art-rules.js) -> Wikipedia article.
const TITLES = {
  milkpack: 'Milk', milkpouch: 'Milk bag', parotta: 'Parotta', salami: 'Salami', icecream: 'Ice cream', chana: 'Chickpea', roasted: 'Leblebi', soya: 'Textured vegetable protein',
  rocksalt: 'Halite', honey: 'Honey', brownsugar: 'Brown sugar', cookingoil: 'Cooking oil', sesameoil: 'Sesame oil', mustardoil: 'Mustard oil', pickle: 'South Asian pickle', podi: 'Idli podi',
  gingerpaste: 'Ginger garlic paste', tomatopaste: 'Tomato paste', jam: 'Fruit preserves', vinegar: 'Vinegar', ketchup: 'Ketchup', cuminpowder: 'Cumin', fenugreek: 'Fenugreek', hing: 'Asafoetida',
  cloves: 'Clove', cinnamon: 'Cinnamon', fryums: 'Fryums', cola: 'Cola', watercan: 'Water dispenser', syrup: 'Sharbat (drink)', mangodrink: 'Mango juice', ors: 'Oral rehydration therapy',
  maltdrink: 'Malted milk', greentea: 'Tea bag', gum: 'Chewing gum', candy: 'Hard candy', halwa: 'Halva', gavvalu: 'Gavvalu', chocolate: 'Chocolate', cashew: 'Cashew', pistachio: 'Pistachio',
  almonds: 'Almond', dates: 'Date palm', dryfruit: 'Dried fruit', mix: 'Idli', upma: 'Upma', gulabjamun: 'Gulab jamun', vermicelli: 'Vermicelli', diapers: 'Diaper', wipes: 'Wet wipe',
  babyfood: 'Baby food', babycare: 'Lotion', soapnut: 'Sapindus', facewash: 'Cleanser', shavingcream: 'Shaving cream', cream: 'Cold cream', pads: 'Sanitary napkin', hairoil: 'Hair oil',
  shampoo: 'Shampoo', aftershave: 'Aftershave', toothpowder: 'Tooth powder', toothpaste: 'Toothpaste', freshener: 'Air freshener', mop: 'Mop', cloth: 'Microfiber', coconutbroom: 'Coconut palm',
  broom: 'Broom', barsoap: 'Laundry soap', liquidwash: 'Laundry detergent', scrubber: 'Cleaning pad', polish: 'Brass', cleaner: 'Cleaning agent', spray: 'Aerosol spray', rodent: 'Mousetrap',
  vaporizer: 'Insect repellent', balm: 'Tiger Balm', lozenge: 'Throat lozenge', bandaid: 'Adhesive bandage', toiletroll: 'Toilet paper', clingfilm: 'Plastic wrap', foilbowl: 'Aluminium foil',
  garbagebag: 'Bin bag', camphor: 'Camphor', wicks: 'Candle wick', diya: 'Diya (lamp)', candles: 'Candle', sandal: 'Sandalwood', dhoop: 'Incense', notebook: 'Notebook', tape: 'Adhesive tape', bulb: 'LED lamp',
};

async function get(url) {
  for (let tries = 1; ; tries++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'KiranaCatalog/1.0 (local shop catalogue script)' }, signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (res?.ok) return res;
    if (tries === 4) return null;
    await sleep((Number(res?.headers.get('retry-after')) || 10) * 1000 + 1000);
  }
}
const api = (host, params) => get(`https://${host}/w/api.php?action=query&format=json&${new URLSearchParams(params)}`).then(async r => (r ? (await r.json()).query : null));

async function fetchCandidates() {
  const keys = Object.keys(TITLES).filter(k => !chosen[k] && !cand[k]?.length);
  const fileOf = new Map(); // key -> "File:..."
  for (let i = 0; i < keys.length; i += 40) {
    const part = keys.slice(i, i + 40);
    const q = await api('en.wikipedia.org', { titles: part.map(k => TITLES[k]).join('|'), redirects: 1, prop: 'pageimages', piprop: 'name', pilimit: 'max' });
    if (!q) throw new Error('Wikipedia did not answer; run again later.');
    const renamed = new Map([...(q.normalized || []), ...(q.redirects || [])].map(r => [r.from, r.to]));
    const pages = new Map(Object.values(q.pages).map(p => [p.title, p.pageimage]));
    for (const k of part) {
      let title = TITLES[k];
      while (renamed.has(title)) title = renamed.get(title);
      if (pages.get(title)) fileOf.set(k, 'File:' + pages.get(title).replace(/_/g, ' '));
    }
    await sleep(3000);
  }
  const info = new Map();
  const files = [...new Set(fileOf.values())];
  for (let i = 0; i < files.length; i += 40) {
    const q = await api('commons.wikimedia.org', { titles: files.slice(i, i + 40).join('|'), prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: 500 });
    if (!q) throw new Error('Commons did not answer; run again later.');
    for (const p of Object.values(q.pages)) if (p.imageinfo) info.set(p.title, p.imageinfo[0]);
    await sleep(3000);
  }
  console.log(fileOf.size, 'articles have a picture, of', keys.length);
  for (const [key, file] of fileOf) {
    const i = info.get(file), m = i?.extmetadata || {}, licence = m.LicenseShortName?.value || '';
    if (i?.mime !== 'image/jpeg' || !/^(CC0|CC BY(-SA)? \d|Public domain)/i.test(licence)) { console.log(key, 'no free photo'); continue; }
    await sleep(3000);
    const res = await get(i.thumburl);
    if (!res) { console.log(key, 'download refused'); continue; }
    const name = `zz-${key}-0.jpg`;
    fs.writeFileSync(path.join(root, 'public/images/products', name), Buffer.from(await res.arrayBuffer()));
    cand[key] = [{ file: name, page: i.descriptionurl, author: strip(m.Artist?.value).slice(0, 80) || 'unknown', licence }];
    fs.writeFileSync(CAND, JSON.stringify(cand, null, 1) + '\n');
    console.log(key, 'ok');
  }
}

(async () => {
  const [mode, ...picks] = process.argv.slice(2);
  if (mode !== 'pick') return fetchCandidates().then(() => console.log('done'));
  for (const [key, n = 0] of picks.map(s => s.split('='))) {
    const c = cand[key]?.[Number(n)];
    if (!c) throw new Error(`no candidate ${n} for ${key}`);
    fs.copyFileSync(path.join(root, 'public/images/products', c.file), path.join(root, 'public/img', `art-${key}.jpg`));
    chosen[key] = { image: `/img/art-${key}.jpg`, page: c.page, author: c.author, licence: c.licence };
  }
  fs.writeFileSync(CHOSEN, JSON.stringify(chosen, null, 1) + '\n');
  console.log('chosen photos:', Object.keys(chosen).length);
})();
