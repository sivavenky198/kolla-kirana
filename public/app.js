'use strict';
// Homepage and /shop, both drawn from /api/catalog (the same list the owner edits in /admin).
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rs = n => '₹' + n.toLocaleString('en-IN');
const PAGE = 40, RAIL = 12;
const isHome = document.body.dataset.page === 'home';
const params = new URLSearchParams(location.search);
const state = { cat: Number(params.get('c') ?? -1), sub: '', brand: '', q: params.get('q') || '', saved: params.has('saved'), shown: PAGE };

const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const load = (k, other) => { try { return JSON.parse(localStorage.getItem(k)) ?? other; } catch { return other; } };
let S, cats = [], cards = [], cart = load('kbr-cart', {});
const byId = new Map(), byCard = new Map(), wish = new Set(load('kbr-wish', []));

const title = p => `${p.brand} ${p.name}`.trim();
const off = p => p.mrp > p.price ? Math.round((p.mrp - p.price) / p.mrp * 100) : 0;

// p.image is a photo of this pack. p.art is a photo of the kind of item, shown with a brand label so nobody takes it for the pack.
function picture(p) {
  const src = p.image || p.art;
  return src ? `<img src="${esc(src)}" alt="${esc(title(p))}" loading="lazy" data-brand="${esc(p.brand || p.name)}">${!p.image && p.brand ? `<span class="label">${esc(p.brand)}</span>` : ''}`
    : `<span class="ph"><b>${esc(p.brand || p.name)}</b></span>`;
}
// A picture that fails to load becomes a plain name tile.
document.addEventListener('error', e => {
  const img = e.target;
  if (img.tagName === 'IMG') img.outerHTML = `<span class="ph"><b>${esc(img.dataset.brand || '')}</b></span>`;
}, true);

function button(p) {
  if (!p.ok) return '<button type="button" class="add" disabled>Out of stock</button>';
  const n = cart[p.id], name = esc(`${title(p)} ${p.size}`);
  return n ? `<div class="step" data-box="${p.id}"><button type="button" data-d="-1" data-id="${p.id}" aria-label="Remove one ${name}">−</button><b aria-live="polite">${n}</b><button type="button" data-d="1" data-id="${p.id}" aria-label="Add one more ${name}">+</button></div>`
    : `<button type="button" class="add" data-box="${p.id}" data-d="1" data-id="${p.id}" aria-label="Add ${name}">ADD</button>`;
}

function cardHtml(c) {
  const p = c.sizes[c.pick], saved = wish.has(c.id), pct = off(p);
  const veg = p.veg ? `<span class="veg${p.veg === 2 ? ' non' : ''}" role="img" aria-label="${p.veg === 2 ? 'Non-vegetarian' : 'Vegetarian'}"></span>` : '';
  const sizes = c.sizes.length > 1 ? `<select class="size" data-pick="${c.id}" aria-label="Pack size of ${esc(title(p))}">${c.sizes.map((s, i) => `<option value="${i}"${i === c.pick ? ' selected' : ''}>${esc(s.size)} · ${rs(s.price)}${s.ok ? '' : ' (out)'}</option>`).join('')}</select>`
    : `<span class="one">${esc(p.size)}</span>`;
  return `<li class="card${p.ok ? '' : ' gone'}" data-k="${c.id}">
    <div class="marks">${veg}${pct ? `<span class="off">${pct}% OFF</span>` : p.badge ? `<span class="tag">${esc(p.badge)}</span>` : ''}
      <button type="button" class="heart" data-wish="${c.id}" aria-pressed="${saved}" aria-label="${saved ? 'Remove from' : 'Add to'} saved items">${saved ? '♥' : '♡'}</button></div>
    <div class="pic">${picture(p)}</div>
    <p class="brand">${esc(p.brand || cats[p.cat].name)}</p>
    <h3 class="name">${esc(p.name)}${p.te ? ` <span lang="te">${esc(p.te)}</span>` : ''}</h3>
    ${sizes}
    <div class="buy"><div class="price"><b>${rs(p.price)}</b>${p.mrp > p.price ? `<s>${rs(p.mrp)}</s>` : ''}</div>${button(p)}</div>
  </li>`;
}

// Same rule as the server's: every word must appear.
const hit = (c, words) => words.every(w => c.hay.includes(w));
function matches() {
  const words = state.q.toLowerCase().split(/\s+/).filter(Boolean);
  return cards.filter(c => (words.length ? hit(c, words) : state.saved ? wish.has(c.id) : state.cat < 0 || c.cat === state.cat)
    && (!state.sub || words.length || c.sub === state.sub) && (!state.brand || c.brand === state.brand));
}

function draw(keep) {
  const home = isHome && !state.q && !state.saved;
  $('#home').hidden = !home;
  $('#browse').hidden = home;
  $('#pills').hidden = home;
  if (home) return;
  if (!keep) state.shown = PAGE;
  const list = matches();
  $('#grid').innerHTML = list.slice(0, state.shown).map(cardHtml).join('')
    || `<li class="none">${state.saved && !state.q ? 'Nothing saved yet. Tap the heart on a product.' : 'Nothing matches. Try another word, or write it in the notes when you order: the shop can bring it.'}</li>`;
  $('#heading').innerHTML = `${esc(state.q ? `Results for “${state.q}”` : state.saved ? 'Saved items' : state.sub || (state.cat < 0 ? 'All products' : cats[state.cat].name))} <span>${list.length} products</span>`;
}

function drawNav() {
  const all = [[-1, 'All', ''], ...cats.map((c, i) => [i, c.name, c.icon])];
  const pill = ([i, name]) => `<button type="button" class="pill" data-cat="${i}" aria-pressed="${!state.saved && state.cat === i}">${esc(name)}</button>`;
  const savedPill = `<button type="button" class="pill" data-saved aria-pressed="${state.saved}">♡ Saved</button>`;
  $('#pills').innerHTML = all.map(pill).join('') + savedPill;
  $('#side').innerHTML = all.map(([i, name]) => `<button type="button" data-cat="${i}" aria-pressed="${!state.saved && state.cat === i}">${esc(name)}<span>${cards.filter(c => i < 0 || c.cat === i).length}</span></button>`).join('') + savedPill;
  const inCat = cards.filter(c => c.cat === state.cat);
  const subs = state.saved || state.q ? [] : [...new Set(inCat.map(c => c.sub))];
  $('#subs').hidden = !subs.length;
  $('#subs').innerHTML = subs.length ? ['', ...subs].map(u => `<button type="button" class="pill" data-sub="${esc(u)}" aria-pressed="${state.sub === u}">${esc(u || 'All')}</button>`).join('') : '';
  const tally = new Map();
  for (const c of matches().concat(state.brand ? cards.filter(c => c.cat === state.cat && (!state.sub || c.sub === state.sub)) : [])) if (c.brand) tally.set(c.brand, (tally.get(c.brand) || 0) + 1);
  const brands = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(x => x[0]);
  $('#brands').hidden = brands.length < 2;
  $('#brands').innerHTML = ['', ...brands].map(b => `<button type="button" class="pill" data-brand="${esc(b)}" aria-pressed="${state.brand === b}">${esc(b || 'All brands')}</button>`).join('');
}

function drawHome() {
  if (!isHome) return;
  $('#icons').innerHTML = cats.map((c, i) => `<a href="/shop?c=${i}"><span aria-hidden="true">${esc(c.icon)}</span>${esc(c.name)}</a>`).join('');
  $('#rails').innerHTML = cats.map((c, i) => {
    const list = cards.filter(x => x.cat === i).slice(0, RAIL);
    return list.length ? `<section class="rail"><div><h2>${esc(c.name)}</h2><a href="/shop?c=${i}">See all</a></div><ul>${list.map(cardHtml).join('')}</ul></section>` : '';
  }).join('');
}

function totals() {
  const rows = Object.entries(cart).map(([id, n]) => ({ p: byId.get(id), n })).filter(r => r.p);
  const count = rows.reduce((a, r) => a + r.n, 0), sub = rows.reduce((a, r) => a + r.p.price * r.n, 0);
  const free = S.freeDeliveryAbove > 0 && sub >= S.freeDeliveryAbove;
  const fee = count && !free ? S.deliveryFee : 0;
  return { rows, count, sub, free, fee, total: sub + fee };
}

function drawCart() {
  const t = totals();
  const words = `${t.count} item${t.count === 1 ? '' : 's'}`;
  $('#cartCount').textContent = words;
  $('#cartTotal').textContent = rs(t.total);
  $('#barText').textContent = `${words} · ${rs(t.total)}`;
  $('#bar').hidden = !t.count;
  document.body.classList.toggle('has-cart', t.count > 0);
  $('#order').disabled = !t.count;
  $('#free').hidden = !(S.freeDeliveryAbove > 0) || !t.count;
  $('#free').innerHTML = `<b>${t.free ? 'You get free delivery' : `Add ${rs(Math.max(0, S.freeDeliveryAbove - t.sub))} more for free delivery`}</b><progress max="${S.freeDeliveryAbove || 1}" value="${Math.min(t.sub, S.freeDeliveryAbove)}">${rs(t.sub)}</progress>`;
  $('#lines').innerHTML = t.rows.map(({ p, n }) => `<div class="line"><div class="thumb">${picture(p)}</div>
      <p>${esc(title(p))}<br><span>${esc(p.size)} · ${rs(p.price)} each</span></p>
      <div class="right"><b>${rs(p.price * n)}</b>${button(p)}</div></div>`).join('') || '<p>Your cart is empty. Tap ADD on any product.</p>';
  $('#bill').hidden = !t.count;
  $('#bill').innerHTML = `<dl><dt>Subtotal</dt><dd>${rs(t.sub)}</dd><dt>Rapido delivery</dt><dd>${t.fee ? rs(t.fee) : 'FREE'}</dd><dt class="total">Total</dt><dd class="total">${rs(t.total)}</dd></dl><p class="note">The shop confirms your final total on WhatsApp.</p>`;
}

function setQty(id, n) {
  const p = byId.get(id);
  if (n > 0 && p?.ok) cart[id] = Math.min(20, n);
  else delete cart[id];
  store('kbr-cart', cart);
}

function change(id, d) {
  if (!byId.has(id)) return;
  setQty(id, (cart[id] || 0) + d);
  // Only the changed buttons are redrawn, so the page does not jump; the focus stays on the same control.
  const held = document.activeElement?.closest?.('#grid, #lines, #rails');
  for (const box of document.querySelectorAll('#grid [data-box], #rails [data-box]')) if (box.dataset.box === id) box.outerHTML = button(byId.get(id));
  drawCart();
  const box = held?.querySelector(`[data-box="${id}"]`);
  (box?.matches('button') ? box : box?.querySelector(`[data-d="${d}"]`))?.focus({ preventScroll: true });
}

async function refresh() {
  const res = await fetch('/api/catalog');
  if (!res.ok) throw new Error('catalog');
  const data = await res.json();
  S = data.shop; cats = data.categories;
  byId.clear(); byCard.clear();
  for (const p of data.products) {
    byId.set(p.id, p);
    if (!byCard.has(p.card)) byCard.set(p.card, { id: p.card, cat: p.cat, sub: p.sub, brand: p.brand, sizes: [], hay: '' });
    const c = byCard.get(p.card);
    c.sizes.push(p);
    c.hay += ` ${p.brand} ${p.name} ${p.te} ${p.aka} ${p.sub} ${cats[p.cat].name}`.toLowerCase();
  }
  for (const c of byCard.values()) c.pick = Math.max(0, c.sizes.findIndex(p => p.ok));
  // Pictured products that can be ordered come first; otherwise the shop's own order stays.
  const rank = c => (c.sizes.some(p => p.ok) ? 0 : 2) + (c.sizes.some(p => p.image) ? 0 : 1);
  cards = [...byCard.values()].sort((a, b) => rank(a) - rank(b));
  for (const [id, n] of Object.entries(cart)) setQty(id, Number.isInteger(n) ? n : 0);
  $('#eta').textContent = S.deliveryBadge || 'Home delivery';
  $('#fee').textContent = `Rapido delivery ${rs(S.deliveryFee)}${S.freeDeliveryAbove > 0 ? ` · free above ${rs(S.freeDeliveryAbove)}` : ''}`;
  $('#foot').innerHTML = `${esc(S.address)}<br>${esc(S.hours)} · <a href="tel:${esc(String(S.phone).replace(/[^\d+]/g, ''))}">Call ${esc(S.phone)}</a>`;
  if (!$('#area').childElementCount) {
    $('#area').innerHTML = S.areas.map(a => `<option>${esc(a)}</option>`).join('');
    const who = load('kbr-who', {});
    for (const [name, value] of Object.entries(who)) if (value && $('#checkout').elements[name]) $('#checkout').elements[name].value = value;
  }
}
const redraw = () => { drawHome(); drawNav(); draw(); drawCart(); };

async function placeOrder(e) {
  e.preventDefault();
  const t = totals();
  if (!t.count) return;
  const form = Object.fromEntries(new FormData($('#checkout')));
  const { note, ...who } = form;
  store('kbr-who', who);
  $('#err').textContent = '';
  $('#order').disabled = true;
  try {
    const res = await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...form, items: t.rows.map(r => ({ id: r.p.id, qty: r.n })) }) });
    const order = await res.json();
    if (!res.ok) {
      $('#err').textContent = order.error;
      await refresh(); redraw(); // prices or stock may have changed
      return;
    }
    placed(order, form);
    cart = {};
    store('kbr-cart', cart);
    await refresh(); redraw();
  } catch {
    $('#err').textContent = 'Could not reach the shop. Check your internet and try again.';
  } finally {
    $('#order').disabled = false;
  }
}

// The order is already saved. WhatsApp is a link the customer taps, so no phone blocks it as a popup.
function placed(order, form) {
  const digits = String(S.phone).replace(/\D/g, ''), to = digits.length === 10 ? '91' + digits : digits;
  const link = `${location.origin}/track?id=${order.id}`;
  const msg = [`Hello Kolla Butchu Raju Kirana Shop, I placed order ${order.id}.`, '',
    ...order.items.map((i, n) => `${n + 1}. ${`${i.brand} ${i.name}`.trim()} (${i.size}) x ${i.qty} = ${rs(i.price * i.qty)}`), '',
    `Delivery: ${order.deliveryFee ? rs(order.deliveryFee) : 'FREE'}`, `Total: ${rs(order.total)} (${form.payment === 'upi' ? 'UPI' : 'cash'} on delivery)`, '',
    `Name: ${form.name}`, `Area: ${form.area}`, `Address: ${form.address}`, ...(form.note ? [`Note: ${form.note}`] : [])].join('\n');
  $('#placed').innerHTML = `<div class="box done"><p class="tick" aria-hidden="true">✓</p><h3>Order placed</h3>
    <p>Your order ID is</p><p class="oid">${esc(order.id)}</p><p>Total ${rs(order.total)}. Send it on WhatsApp so the shop can confirm.</p>
    ${to.length >= 11 ? `<a class="place" href="https://wa.me/${to}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ''}
    <a class="second" href="/track?id=${esc(order.id)}">Track this order</a>
    <p class="note">Keep this link: ${esc(link)}</p></div>`;
  $('#checkout').hidden = true;
  $('#placed').hidden = false;
  $('#dtitle').textContent = 'Thank you';
}

let logged = '', logTimer;
function logSearch() {
  clearTimeout(logTimer);
  const q = state.q.toLowerCase();
  if (q.length < 2 || q === logged) return;
  logged = q;
  fetch('/api/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q }), keepalive: true }).catch(() => {});
}

document.addEventListener('click', e => {
  if (e.target === $('#drawer')) return $('#drawer').close();
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.d) change(b.dataset.id, Number(b.dataset.d));
  else if (b.dataset.wish) {
    const id = b.dataset.wish;
    wish.has(id) ? wish.delete(id) : wish.add(id);
    store('kbr-wish', [...wish]);
    for (const other of document.querySelectorAll(`[data-wish="${id}"]`)) {
      const on = wish.has(id);
      other.textContent = on ? '♥' : '♡';
      other.setAttribute('aria-pressed', on);
      other.setAttribute('aria-label', `${on ? 'Remove from' : 'Add to'} saved items`);
    }
  } else if (b.dataset.cat !== undefined || b.dataset.saved !== undefined) {
    Object.assign(state, { cat: Number(b.dataset.cat ?? -1), saved: b.dataset.saved !== undefined, sub: '', brand: '', q: '' });
    $('#q').value = '';
    drawNav(); draw();
    window.scrollTo(0, 0);
  } else if (b.dataset.sub !== undefined) {
    Object.assign(state, { sub: b.dataset.sub, brand: '' });
    drawNav(); draw();
  } else if (b.dataset.brand !== undefined) {
    state.brand = b.dataset.brand;
    drawNav(); draw();
  }
});
document.addEventListener('change', e => {
  const id = e.target.dataset.pick;
  if (!id) return;
  const c = byCard.get(id), list = e.target.closest('ul').id || e.target.closest('section').querySelector('h2').textContent;
  c.pick = Number(e.target.value);
  const li = e.target.closest('.card');
  li.outerHTML = cardHtml(c);
  (list === 'grid' ? $('#grid') : $('#rails')).querySelector(`[data-pick="${id}"]`)?.focus({ preventScroll: true });
});
$('#q').addEventListener('input', e => {
  Object.assign(state, { q: e.target.value.trim(), brand: '', sub: '', saved: false });
  drawNav(); draw();
  clearTimeout(logTimer);
  logTimer = setTimeout(logSearch, 1500); // only the finished word, not every letter
});
$('#q').addEventListener('change', logSearch);
const open = async () => {
  $('#err').textContent = '';
  $('#checkout').hidden = false; $('#placed').hidden = true; $('#dtitle').textContent = 'Your cart';
  $('#drawer').showModal();
  await refresh().then(redraw, () => {});
};
$('#cartBtn').addEventListener('click', open);
$('#bar').addEventListener('click', open);
$('#close').addEventListener('click', () => $('#drawer').close());
$('#checkout').addEventListener('submit', placeOrder);
new IntersectionObserver(e => { if (e[0].isIntersecting && state.shown < matches().length) { state.shown += PAGE; draw(true); } }, { rootMargin: '600px' }).observe($('#sentinel'));

$('#q').value = state.q;
refresh().then(() => {
  if (!(state.cat >= -1 && state.cat < cats.length)) state.cat = -1;
  redraw();
}).catch(() => { $('#home').hidden = true; $('#heading').textContent = 'Could not load the products. Please refresh the page.'; });
