// The one product list. catalog-seed.json holds the starting values; everything the owner changes in /admin is kept
// apart in DATA_DIR/overrides.json, so a redeploy never wipes it. Every page reads through here.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog-seed.json'), 'utf8'));
const categories = seed.categories;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = msg => { throw new HttpError(400, msg); };
const text = (v, min, max, label) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < min || s.length > max) bad(`Check the ${label}.`);
  return s;
};
const whole = (v, min, max, label) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) bad(`Check the ${label}.`);
  return n;
};
// A saved file of this site, or an https picture address (not the Google results page).
const imageUrl = v => {
  if (typeof v !== 'string') bad('Check the picture address.');
  if (v === '' || /^\/(images\/products|img|uploads)\/[a-z0-9-]+\.(jpg|jpeg|png|webp|avif|gif)$/.test(v)) return v;
  let u;
  try { u = new URL(v); } catch { bad('That is not a web address.'); }
  if (u.protocol !== 'https:' || v.length > 600) bad('Use an https:// picture address.');
  if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && /^\/(search|imgres|url)/.test(u.pathname)) bad('That is a Google results page, not a picture. Open the picture, right click it and choose Copy image address.');
  return u.href;
};
const kgOf = size => {
  const m = /(\d+(?:\.\d+)?)\s*(kg|g|ml|l)\b/i.exec(size);
  return m ? Number(m[1]) / (['g', 'ml'].includes(m[2].toLowerCase()) ? 1000 : 1) : 0.3;
};
const lower = s => String(s).toLowerCase();

function createStore(dataDir, write, initial) {
  const file = path.join(dataDir, 'overrides.json');
  const saved = initial ?? (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
  const patch = saved.patch || {}, added = saved.added || [];
  const base = new Map([...seed.products, ...added].map(p => [p.id, p]));
  const save = () => write(file, { patch, added });

  function get(id) {
    const p = base.get(id);
    if (!p) return undefined;
    const o = patch[id] || {}, price = o.price ?? p.price;
    // MRP follows the selling price until the owner types a real one, so no discount is ever made up.
    const view = { ...p, ...o, price, mrp: o.mrp ?? price, stock: o.stock ?? null, inStock: o.inStock ?? true, hidden: o.hidden ?? false };
    view.ok = view.inStock && !view.hidden && (view.stock === null || view.stock > 0);
    view.ownPrice = o.price !== undefined;
    return view;
  }
  const all = () => [...base.keys()].map(get);

  // Checks every field first, then returns the change to store. `before` is the product as it is now.
  function check(before, body) {
    const next = {};
    if (body.price !== undefined) next.price = whole(body.price, 1, 99999, 'selling price');
    if (body.mrp !== undefined) next.mrp = body.mrp === '' || body.mrp === null || Number(body.mrp) === 0 ? null : whole(body.mrp, 1, 99999, 'MRP');
    if (body.stock !== undefined) next.stock = body.stock === '' || body.stock === null ? null : whole(body.stock, 0, 99999, 'stock quantity');
    if (body.inStock !== undefined) next.inStock = Boolean(body.inStock);
    if (body.hidden !== undefined) next.hidden = Boolean(body.hidden);
    if (body.image !== undefined) next.image = imageUrl(typeof body.image === 'string' ? body.image.trim() : body.image);
    if (body.name !== undefined) next.name = text(body.name, 2, 80, 'name');
    const price = next.price ?? before.price;
    const mrp = next.mrp !== undefined ? next.mrp : patch[before.id]?.mrp;
    if (mrp && mrp < price) bad('MRP cannot be below the selling price.');
    return next;
  }
  function apply(id, next) {
    const o = { ...patch[id], ...next };
    for (const k of Object.keys(o)) if (o[k] === null) delete o[k];
    patch[id] = o;
  }
  function update(id, body) {
    const before = get(id);
    if (!before) throw new HttpError(404, 'Product not found.');
    apply(id, check(before, body));
    save();
    return get(id);
  }
  // All changes or none.
  function updateMany(changes) {
    const ready = changes.map(([id, body, row]) => {
      try {
        const before = get(id);
        if (!before) bad('No product has that id.');
        return [id, check(before, body)];
      } catch (e) {
        if (e.status) bad(`Row ${row}: ${e.message}`);
        throw e;
      }
    });
    for (const [id, next] of ready) apply(id, next);
    save();
  }

  function add(body) {
    const cat = whole(body.cat, 0, categories.length - 1, 'category');
    const brand = text(body.brand ?? '', 0, 60, 'brand'), name = text(body.name, 2, 80, 'name'), size = text(body.size, 1, 30, 'pack size');
    const price = whole(body.price, 1, 99999, 'selling price');
    const id = 'own-' + crypto.randomBytes(5).toString('hex');
    const twin = all().find(p => lower(p.brand) === lower(brand) && lower(p.name) === lower(name)); // same product, one more size
    const product = { id, card: twin?.card || id, brand, name, te: '', aka: '', size, kg: kgOf(size), cat, sub: twin?.sub || 'New arrivals', price, mrp: price,
      veg: [0, 1, 2].includes(body.veg) ? body.veg : 0, badge: '', image: twin?.image || '', art: twin?.art || '' };
    const next = {};
    for (const k of ['mrp', 'stock', 'image']) if (body[k] !== undefined && body[k] !== '') next[k] = body[k];
    const checked = check({ ...product, price }, next);
    added.push(product);
    base.set(id, product);
    apply(id, checked);
    save();
    return get(id);
  }

  // Stock is only counted for products the owner gave a quantity.
  function take(items) {
    let changed = false;
    for (const i of items) if (patch[i.id]?.stock !== undefined) { patch[i.id].stock = Math.max(0, patch[i.id].stock - i.qty); i.taken = true; changed = true; }
    if (changed) save();
  }
  function giveBack(items) {
    let changed = false;
    for (const i of items) if (i.taken && patch[i.id]?.stock !== undefined) { patch[i.id].stock += i.qty; i.taken = false; changed = true; }
    if (changed) save();
  }

  // Every word must appear; the storefront search does the same in public/app.js.
  const matches = q => {
    const words = lower(q).split(/\s+/).filter(Boolean);
    return all().filter(p => !p.hidden && words.every(w => lower(`${p.brand} ${p.name} ${p.te} ${p.aka} ${p.sub} ${categories[p.cat].name}`).includes(w)));
  };

  // For saving to a database: which products the owner has touched, what was changed, and how to undo a change that could not be saved.
  const touched = () => [...new Set([...Object.keys(patch), ...added.map(p => p.id)])];
  const edit = id => ({ edited: patch[id] ?? null, added: added.find(p => p.id === id) ?? null });
  function revert(id, was = { edited: null, added: null }) {
    if (was.edited) patch[id] = was.edited;
    else delete patch[id];
    const i = added.findIndex(p => p.id === id);
    if (i >= 0 && !was.added) { added.splice(i, 1); base.delete(id); }
  }

  return { get, all, update, updateMany, add, take, giveBack, matches, touched, edit, revert };
}

module.exports = { createStore, categories, HttpError, bad, text, whole };
