'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rs = n => '₹' + n.toLocaleString('en-IN');
const STEPS = [['new', 'Placed'], ['packing', 'Packing'], ['ready', 'Packed'], ['out', 'On the Way'], ['delivered', 'Delivered'], ['received', 'Received']];
const NAMES = Object.fromEntries([...STEPS, ['cancelled', 'Cancelled']]);
let timer, id = (new URLSearchParams(location.search).get('id') || '').toUpperCase();

function draw(o) {
  $('#order').hidden = false;
  $('#head').textContent = `Order ${o.id}: ${NAMES[o.status]}`;
  const at = STEPS.findIndex(s => s[0] === o.status);
  $('#steps').innerHTML = o.status === 'cancelled' ? '' : STEPS.map(([, label], i) =>
    `<li class="${i < at || o.status === 'received' ? 'done' : i === at ? 'now' : ''}"${i === at ? ' aria-current="step"' : ''}>${label}</li>`).join('');
  const d = o.dispatch, rider = d?.captainName && o.status !== 'cancelled';
  $('#rider').innerHTML = rider ? `<b>${esc(d.captainName)}</b> is your delivery captain. ${d.captainPhone ? `<a href="tel:${esc(d.captainPhone)}">Call ${esc(d.captainPhone)}</a>` : ''}
    ${d.trackingUrl ? `<a href="${esc(d.trackingUrl)}" rel="noopener">Live location</a>` : ''}` : '';
  $('#pay').hidden = !o.upiLink;
  if (o.upiLink) Object.assign($('#pay'), { href: o.upiLink, textContent: `Pay ${rs(o.total)} by UPI` });
  $('#payNote').textContent = o.status === 'cancelled' ? (o.paid ? 'You had paid. Call the shop for your refund.' : '')
    : o.paid ? 'Payment received.' : `Pay ${o.payment === 'upi' ? 'by UPI' : 'in cash'} on delivery.`;
  $('#lines').innerHTML = o.items.map(i => `<li><span>${i.qty} × ${esc(`${i.brand || ''} ${i.name}`.trim())} <small>${esc(i.size)}</small></span><b>${rs(i.price * i.qty)}</b></li>`).join('');
  $('#sums').innerHTML = `<dt>Rapido delivery</dt><dd>${o.deliveryFee ? rs(o.deliveryFee) : 'FREE'}</dd><dt class="total">Total</dt><dd class="total">${rs(o.total)}</dd>`;
  $('#help').textContent = o.shopPhone ? 'Questions? Call ' + o.shopPhone : '';
}

async function poll() {
  clearTimeout(timer);
  if (!id) return;
  try {
    const res = await fetch('/api/orders/' + encodeURIComponent(id));
    if (res.status === 404) { $('#order').hidden = true; $('#err').textContent = 'No order has that ID. Check the letters and numbers.'; return; }
    if (!res.ok) throw new Error();
    const order = await res.json();
    $('#err').textContent = '';
    draw(order);
    if (['received', 'cancelled'].includes(order.status)) return;
  } catch {
    $('#err').textContent = 'Connection lost. Retrying.';
  }
  timer = setTimeout(poll, 6000);
}

$('#find').addEventListener('submit', async e => {
  e.preventDefault();
  clearTimeout(timer);
  const typed = $('#key').value.trim(), digits = typed.replace(/\D/g, '');
  $('#err').textContent = '';
  $('#order').hidden = true;
  $('#mine').hidden = true;
  if (!(/^[\d\s+-]+$/.test(typed) && digits.length >= 10)) {
    id = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (id.length !== 8) { $('#err').textContent = 'An order ID has 8 letters and numbers. Or type your 10 digit mobile number.'; return; }
    history.replaceState(null, '', '/track?id=' + id);
    return poll();
  }
  id = '';
  const res = await fetch('/api/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: typed }) }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok) { $('#err').textContent = data?.error || 'Could not reach the shop. Try again.'; return; }
  $('#mine').hidden = false;
  $('#mine').innerHTML = data.orders.length ? `<h2>Your recent orders</h2><ul class="lines">${data.orders.map(o =>
    `<li><span>${new Date(o.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ID ${esc(o.ref)}…</span><b>${NAMES[o.status]}</b></li>`).join('')}</ul>
    <p class="note">Enter the full order ID to see the items.</p>` : '<p>No orders for that number yet.</p>';
});

if (id) { $('#key').value = id; poll(); }
