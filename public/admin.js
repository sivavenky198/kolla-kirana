'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rs = n => '₹' + n.toLocaleString('en-IN');
const NAMES = { new: 'Placed', packing: 'Packing', ready: 'Packed', out: 'On the Way', delivered: 'Delivered', received: 'Received', cancelled: 'Cancelled' };
const DONE = ['received', 'cancelled']; // a delivered order stays on the board until it is marked received
const LOW = 5;

let data, products = [], categories = [], seen, timer, audio, lastRaw, shown = 50, started;
const drafts = {}; // captain fields survive re-renders

async function call(url, body, type = 'application/json') {
  const res = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || 'Something went wrong.'), { status: res.status });
  return json;
}
function signedOut(message) {
  clearTimeout(timer);
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#loginError').textContent = message;
}

async function refresh() {
  clearTimeout(timer);
  try {
    data = await call('/api/admin/orders');
    $('#login').hidden = true;
    $('#app').hidden = false;
    $('#problem').textContent = '';
    if (!started) { started = true; showView(); }
    const fresh = data.orders.filter(o => o.status === 'new');
    if (seen && fresh.some(o => !seen.has(o.id))) { ring(); if (view() === 'inventory' || view() === 'products') loadProducts(); }
    seen = new Set(data.orders.map(o => o.id));
    const raw = JSON.stringify(data) + new Date().toDateString();
    if (raw !== lastRaw) { lastRaw = raw; drawOrders(); drawSelling(); }
  } catch (err) {
    if (err.status === 401) return signedOut(started ? 'Please sign in again.' : '');
    $('#problem').textContent = 'Lost connection to the shop server. Retrying.';
  }
  timer = setTimeout(refresh, 5000);
}

function ring() {
  if (audio) {
    for (const t of [0, .25, .5]) {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(.2, audio.currentTime + t);
      gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + t + .2);
      osc.connect(gain).connect(audio.destination);
      osc.start(audio.currentTime + t);
      osc.stop(audio.currentTime + t + .2);
    }
  }
  if (window.Notification?.permission === 'granted') {
    try { new Notification('New order at the shop'); } catch { /* phones need a service worker; the sound still plays */ }
  }
}

// ---------- Orders ----------
const itemText = i => `${i.qty} × ${`${i.brand || ''} ${i.name}`.trim()}, ${i.size}`;
const whatsapp = o => {
  const msg = `Kolla Butchu Raju Kirana Shop: your order ${o.id} is now "${NAMES[o.status]}". Total ₹${o.total}. Track it: ${location.origin}/track?id=${o.id}`;
  return `<a class="pill ghost" href="https://wa.me/91${o.customer.phone}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp status</a>`;
};
const when = d => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const address = c => [c.address, c.landmark, c.area, c.pincode].filter(Boolean).join(', ');

function card(o) {
  const c = o.customer, d = o.dispatch;
  const trips = Math.ceil(o.weightKg / data.shop.maxKgPerTrip);
  const btn = (action, label, ghost) => `<button type="button" class="pill ${ghost ? 'ghost' : ''}" data-id="${o.id}" data-action="${action}">${label}</button>`;
  const copy = (value, label) => `<button type="button" class="pill ghost" data-copy="${esc(value)}">${label}</button>`;
  let next = '';
  if (o.status === 'new') next = btn('accept', 'Start packing');
  if (o.status === 'packing') next = btn('ready', data.autoDispatch ? 'Packed, call rider' : 'Mark packed');
  if (o.status === 'out') next = `${d?.captainName ? `<p>With <b>${esc(d.captainName)}</b>, <a href="tel:${esc(d.captainPhone)}">${esc(d.captainPhone)}</a></p>` : ''}${btn('delivered', 'Mark delivered')}`;
  if (o.status === 'delivered') next = btn('received', 'Customer received');
  if (o.status === 'ready') {
    const note = d?.state === 'requested' ? 'Rider requested from the delivery partner.'
      : d?.state === 'failed' ? `Automatic booking failed: ${esc(d.error)}. Book in the Rapido app.`
      : d?.state === 'booking' ? 'Calling the delivery partner.'
      : 'Book a parcel ride in the Rapido app.';
    const key = (f, auto) => `data-draft="${o.id}.${f}" id="${f}-${o.id}" value="${esc(drafts[`${o.id}.${f}`] ?? auto ?? '')}"`;
    next = `<div class="rider">
      <p>${note}</p>
      <div class="row">${copy(data.shop.address, 'Copy pickup')}${copy(address(c), 'Copy drop address')}${copy(c.phone, 'Copy receiver number')}${data.autoDispatch ? btn('rebook', 'Try booking again', true) : ''}</div>
      <label>Captain name (optional) <input ${key('captainName', d?.captainName)}></label>
      <label>Captain mobile (optional) <input inputmode="numeric" ${key('captainPhone', d?.captainPhone)}></label>
      ${btn('dispatch', 'On the way')}
    </div>`;
  }
  return `<article class="order card" data-status="${o.status}">
    <header><b>${o.id}</b><span class="tag">${NAMES[o.status]}</span><time>${when(o.createdAt)}</time></header>
    <p><b>${esc(c.name)}</b>, <a href="tel:${c.phone}">${c.phone}</a></p>
    <p class="muted">${esc(address(c))}</p>
    <ul>${o.items.map(i => `<li><span>${esc(itemText(i))}</span><span>${rs(i.price * i.qty)}</span></li>`).join('')}</ul>
    ${c.note ? `<p class="note">Note: ${esc(c.note)}</p>` : ''}
    <p class="money"><b>${rs(o.total)}</b> ${o.payment === 'upi' ? 'UPI' : 'Cash'} on delivery ${o.paid ? '<span class="ok">✓ Paid</span>' : btn('paid', 'Payment received', true)}</p>
    ${trips > 1 ? `<p class="due">${o.weightKg} kg, too heavy for one bike. Plan ${trips} trips or a 3-wheeler.</p>` : ''}
    ${next}
    <div class="row">${whatsapp(o)}${['new', 'packing', 'ready'].includes(o.status) ? btn('cancel', 'Cancel order', true) : ''}</div>
  </article>`;
}

function drawOrders() {
  const orders = data.orders;
  const count = s => orders.filter(o => o.status === s).length;
  const open = orders.filter(o => !DONE.includes(o.status));
  const todo = [[count('new'), 'to start'], [count('packing'), 'being packed'], [count('ready'), 'waiting for a rider'], [count('out'), 'on the way'], [count('delivered'), 'delivered, to close']].filter(t => t[0]).map(t => t.join(' '));
  $('#takeaway').textContent = todo.length ? `Orders: ${todo.join(', ')}.` : 'Nothing waiting at the counter.';
  document.title = `${count('new') ? `(${count('new')}) ` : ''}Owner dashboard`;
  $('#kpis').innerHTML = kpis([['New', count('new')], ['Packing', count('packing')], ['Packed', count('ready')], ['On the way', count('out')]]);
  const { id: focused, selectionStart } = document.activeElement;
  $('#board').innerHTML = [...open].reverse().map(card).join('') || '<p class="empty">No open orders. New ones appear here by themselves.</p>';
  const again = focused && document.getElementById(focused);
  if (again) { again.focus(); again.setSelectionRange?.(selectionStart, selectionStart); }
  $('#table').innerHTML = orders.length ? `<thead><tr><th>Order</th><th>Time</th><th>Customer</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th></tr></thead><tbody>${[...orders].reverse().slice(0, 200).map(o =>
    `<tr><td><b>${o.id}</b></td><td>${when(o.createdAt)}</td><td>${esc(o.customer.name)}<br><a href="tel:${o.customer.phone}">${o.customer.phone}</a><br><small>${esc(address(o.customer))}</small></td><td>${o.items.map(i => esc(itemText(i))).join('<br>')}</td><td>${rs(o.total)}</td><td>${o.payment === 'upi' ? 'UPI' : 'Cash'}${o.paid ? ', paid' : ''}</td><td>${NAMES[o.status]}${o.status === 'cancelled' && o.paid ? ', refund due' : ''}<br>${whatsapp(o)}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="empty">No orders yet.</td></tr></tbody>';
}
const kpis = list => list.map(([label, value, sub], i) => `<article class="kpi card ${i ? '' : 'hero'}"><p>${label}</p><strong>${value}</strong>${sub ? `<small>${sub}</small>` : ''}</article>`).join('');

$('#orders').addEventListener('input', e => { if (e.target.dataset.draft) drafts[e.target.dataset.draft] = e.target.value; });
$('#orders').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.copy !== undefined) {
    const label = b.textContent;
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; setTimeout(() => b.textContent = label, 1200); }
    catch { prompt('Copy this', b.dataset.copy); }
    return;
  }
  const { id, action } = b.dataset;
  const order = data.orders.find(o => o.id === id);
  if (action === 'cancel' && !confirm(`Cancel order ${id}?${order.paid ? ' The customer has paid, so refund them.' : ''}`)) return;
  const body = { action };
  if (action === 'dispatch') for (const f of ['captainName', 'captainPhone']) body[f] = document.getElementById(`${f}-${id}`).value;
  b.disabled = true;
  try {
    await call('/api/admin/orders/' + id, body);
    lastRaw = '';
    await refresh();
  } catch (err) {
    b.disabled = false;
    alert(err.message);
  }
});

// ---------- Top selling ----------
function drawSelling() {
  const sold = data.orders.filter(o => o.status !== 'cancelled');
  const since = days => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - days + 1); return sold.filter(o => new Date(o.createdAt) >= d); };
  const sum = list => list.reduce((s, o) => s + o.total, 0);
  $('#sKpis').innerHTML = kpis([['Revenue today', rs(sum(since(1))), `${since(1).length} orders`], ['Revenue 7 days', rs(sum(since(7))), `${since(7).length} orders`],
    ['Revenue 30 days', rs(sum(since(30))), `${since(30).length} orders`], ['All orders', sold.length, 'cancelled ones left out']]);
  const week = [6, 5, 4, 3, 2, 1, 0].map(back => {
    const d = new Date(); d.setDate(d.getDate() - back);
    return { label: d.toDateString().slice(0, 3), value: sum(sold.filter(o => new Date(o.createdAt).toDateString() === d.toDateString())) };
  });
  const max = Math.max(...week.map(w => w.value));
  $('#bars').innerHTML = max ? `<svg viewBox="0 0 350 180" role="img" aria-label="Order value per day">${week.map((w, i) => {
    const h = Math.round(w.value / max * 130);
    return `<g><title>${w.label}: ${rs(w.value)}</title><rect x="${i * 50 + 10}" y="${150 - h}" width="30" height="${h}" rx="4" class="${i === 6 ? 'now' : ''}"/>
      <text x="${i * 50 + 25}" y="${143 - h}">${w.value ? rs(w.value) : ''}</text><text x="${i * 50 + 25}" y="170">${w.label}</text></g>`;
  }).join('')}</svg>` : '<p class="empty">Sales show here after the first order.</p>';
  const items = since(30).flatMap(o => o.items);
  const bars = (tally, fmt) => {
    const top = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return top.map(([name, n]) => `<p class="bar-row"><span>${esc(name)}</span><b>${fmt(n)}</b><progress value="${n}" max="${top[0][1]}"></progress></p>`).join('') || '<p class="empty">Nothing sold yet.</p>';
  };
  const tally = (key, amount) => items.reduce((t, i) => (t[key(i)] = (t[key(i)] || 0) + amount(i), t), {});
  $('#top').innerHTML = bars(tally(i => `${`${i.brand || ''} ${i.name}`.trim()}, ${i.size}`, i => i.qty), n => `${n} sold`);
  $('#topCats').innerHTML = bars(tally(i => i.cat || 'Other', i => i.price * i.qty), rs);
}

// ---------- Products ----------
async function loadProducts() {
  try {
    ({ products, categories } = await call('/api/admin/products'));
    if (!$('#addCat').childElementCount) $('#addCat').innerHTML = categories.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join('');
    drawProducts();
    drawInventory();
  } catch (err) {
    if (err.status === 401) return signedOut('Please sign in again.');
    $('#problem').textContent = err.message;
  }
}

function matching() {
  const words = $('#pSearch').value.toLowerCase().split(/\s+/).filter(Boolean);
  const filter = $('#pFilter').value;
  return products.filter(p => words.every(w => `${p.brand} ${p.name} ${p.size} ${p.te} ${p.id}`.toLowerCase().includes(w))
    && (filter === 'all' || (filter === 'default' && !p.ownPrice) || (filter === 'nopic' && !p.image) || (filter === 'out' && !p.ok)));
}

const input = (p, field, value, extra) => `<input data-f="${field}" value="${value ?? ''}" aria-label="${field} of ${esc(`${p.brand} ${p.name} ${p.size}`)}" ${extra}>`;
const row = p => `<tr data-id="${p.id}">
  <td class="thumb">${p.image || p.art ? `<img src="${esc(p.image || p.art)}" alt="" loading="lazy">` : ''}${!p.image && p.art ? '<small>item photo</small>' : ''}</td>
  <td><b>${esc(`${p.brand} ${p.name}`.trim())}</b><br><small>${esc(p.size)} · ${esc(categories[p.cat].name)}</small><br><span class="state" role="status"></span></td>
  <td data-l="MRP ₹">${input(p, 'mrp', p.mrp, 'type="number" min="0" class="num"')}</td>
  <td data-l="Selling ₹">${input(p, 'price', p.price, 'type="number" min="1" class="num"')}${p.ownPrice ? '' : '<br><small class="muted">starting price</small>'}</td>
  <td data-l="Stock qty">${input(p, 'stock', p.stock, 'type="number" min="0" class="num" placeholder="–"')}</td>
  <td><label class="switch"><input type="checkbox" data-f="inStock"${p.inStock ? ' checked' : ''}> ${p.inStock ? 'In stock' : 'Out of stock'}</label><label class="switch"><input type="checkbox" data-f="hidden"${p.hidden ? ' checked' : ''}> Hide</label></td>
  <td class="pics"><label class="pill file">Upload Photo<input type="file" data-f="upload" accept="image/*"></label>${input(p, 'image', esc(p.image), 'class="url" placeholder="Paste Image URL"')}</td>
</tr>`;

function drawProducts() {
  const list = matching();
  $('#ptable').innerHTML = `<thead><tr><th></th><th>${list.length} products</th><th>MRP ₹</th><th>Selling ₹</th><th>Stock qty</th><th>Availability</th><th>Image</th></tr></thead><tbody>${list.slice(0, shown).map(row).join('') || '<tr><td></td><td class="empty">Nothing matches.</td></tr>'}</tbody>`;
  $('#more').hidden = list.length <= shown;
}
$('#pSearch').addEventListener('input', () => { shown = 50; drawProducts(); });
$('#pFilter').addEventListener('change', () => { shown = 50; drawProducts(); });
$('#more').addEventListener('click', () => { shown += 50; drawProducts(); });

// Phone photos are several MB, over the server's limit, so send a copy no larger than 1000px.
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('This phone could not read that picture. Use a JPG or PNG.'); });
  const k = Math.min(1, 1000 / Math.max(img.width, img.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; // a see-through PNG would otherwise turn black
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise(r => canvas.toBlob(r, 'image/jpeg', .85));
}

const say = (el, message, bad) => { el.textContent = message; el.className = bad ? 'state due' : 'state'; };
$('#ptable').addEventListener('change', async e => {
  const tr = e.target.closest('tr[data-id]'), f = e.target.dataset.f;
  if (!tr) return;
  const id = tr.dataset.id, note = tr.querySelector('.state');
  say(note, 'Saving…');
  try {
    if (f === 'upload') {
      const file = e.target.files[0];
      if (!file) return;
      await call('/api/admin/image/' + id, await shrink(file), 'image/jpeg');
      await loadProducts();
    } else {
      const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      const saved = await call('/api/admin/products/' + id, { [f]: value });
      products[products.findIndex(p => p.id === id)] = saved;
      tr.outerHTML = row(saved);
      drawInventory();
    }
    say($(`#ptable tr[data-id="${id}"] .state`) || note, 'Saved');
  } catch (err) {
    say(note, err.message, true);
  }
});

$('#csv').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  say($('#pState'), 'Importing…');
  try {
    const { rows, changed } = await call('/api/admin/import', await file.text(), 'text/csv');
    say($('#pState'), `Read ${rows} rows, changed ${changed} products.`);
    await loadProducts();
  } catch (err) {
    say($('#pState'), `Nothing was changed. ${err.message}`, true);
  }
  e.target.value = '';
});
$('#addToggle').addEventListener('click', () => { $('#add').hidden = !$('#add').hidden; });
$('#add').addEventListener('submit', async e => {
  e.preventDefault();
  const form = Object.fromEntries(new FormData(e.target));
  try {
    const made = await call('/api/admin/products', { ...form, cat: Number(form.cat), veg: Number(form.veg) });
    e.target.reset();
    e.target.hidden = true;
    say($('#pState'), `Added ${made.brand} ${made.name} ${made.size}. It is on the shop now.`);
    await loadProducts();
  } catch (err) {
    say($('#pState'), err.message, true);
  }
});

// ---------- Inventory ----------
function drawInventory() {
  const counted = products.filter(p => p.stock !== null && !p.hidden).sort((a, b) => a.stock - b.stock);
  const out = products.filter(p => !p.hidden && !p.ok), low = counted.filter(p => p.ok && p.stock <= LOW);
  $('#iKpis').innerHTML = kpis([['Out of stock', out.length, 'customers cannot add these'], ['Low stock', low.length, `${LOW} or fewer left`], ['Counted products', counted.length, `of ${products.length}`]]);
  const table = list => list.length ? `<thead><tr><th>Product</th><th>Pack</th><th>Left</th></tr></thead><tbody>${list.map(p =>
    `<tr><td>${esc(`${p.brand} ${p.name}`.trim())}</td><td>${esc(p.size)}</td><td class="${p.ok && p.stock > LOW ? '' : 'due'}">${p.inStock ? p.stock ?? '–' : 'switched off'}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="empty">None.</td></tr></tbody>';
  $('#outTable').innerHTML = table(out);
  $('#lowTable').innerHTML = table(low);
  $('#stockTable').innerHTML = table(counted);
}
$('#print').addEventListener('click', () => print());

// ---------- Search insights ----------
async function loadSearches() {
  try {
    const { terms } = await call('/api/admin/searches');
    terms.sort((a, b) => b.n - a.n || b.last.localeCompare(a.last));
    const table = list => list.length ? `<thead><tr><th>Searched</th><th>Times</th><th>Matches now</th><th>Last</th></tr></thead><tbody>${list.slice(0, 50).map(t =>
      `<tr><td>${esc(t.term)}</td><td>${t.n}</td><td class="${t.found ? '' : 'due'}">${t.found}</td><td>${when(t.last)}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="empty">Nothing yet.</td></tr></tbody>';
    $('#topSearch').innerHTML = table(terms);
    $('#zeroSearch').innerHTML = table(terms.filter(t => !t.found));
  } catch (err) {
    if (err.status === 401) return signedOut('Please sign in again.');
    $('#problem').textContent = err.message;
  }
}

// ---------- Tabs and sign in ----------
const VIEWS = { orders: 'Orders', products: 'Products & Prices', inventory: 'Inventory Alerts', selling: 'Top Selling', searches: 'Search Insights' };
const view = () => Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : 'orders';
function showView() {
  const now = view();
  for (const id of Object.keys(VIEWS)) document.getElementById(id).hidden = id !== now;
  for (const a of document.querySelectorAll('nav a[href^="#"]')) a.toggleAttribute('aria-current', a.hash === '#' + now);
  $('#heading').textContent = VIEWS[now];
  $('#takeaway').hidden = now !== 'orders';
  if (now === 'products' || now === 'inventory') loadProducts();
  if (now === 'searches') loadSearches();
}
addEventListener('hashchange', showView);

$('#login').addEventListener('submit', async e => {
  e.preventDefault();
  $('#loginError').textContent = '';
  try {
    await call('/api/admin/login', Object.fromEntries(new FormData(e.target)));
    e.target.reset();
    started = false;
    lastRaw = '';
    await refresh();
  } catch (err) {
    $('#loginError').textContent = err.message;
  }
});
$('#logout').addEventListener('click', async () => {
  await call('/api/admin/logout', {}).catch(() => {});
  location.reload();
});
$('#alerts').addEventListener('click', e => {
  audio ??= new AudioContext();
  audio.resume();
  window.Notification?.requestPermission();
  e.target.textContent = 'Order sound is on';
  ring();
});

call('/api/admin/session').then(s => s.signedIn ? refresh() : signedOut(''), () => signedOut('Cannot reach the shop server.'));
