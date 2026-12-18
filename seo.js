// Page titles, link previews (Open Graph) and LocalBusiness data. The site address comes from one place: SITE_URL
// (on Render the address it assigns is used until you set your own).
const config = require('./config.json');

const NAME = 'Kolla Butchu Raju Kirana Shop';
const PAGES = {
  '/': { title: `${NAME} | Groceries & Daily Essentials in Visakhapatnam`, description: `${NAME}, Visakhapatnam (Vizag): order groceries, dairy, rice, dals and staples, snacks and household essentials online or on WhatsApp.` },
  '/shop': { title: `Shop all products | ${NAME}, Visakhapatnam`, description: `Browse every product at ${NAME} in Gajuwaka, Visakhapatnam: prices, pack sizes and home delivery.` },
};

// Owners type "yourshop.in" as often as "https://yourshop.in/": both mean the same address.
const siteUrl = env => {
  const url = String(env.SITE_URL || env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  return url && !/^https?:\/\//i.test(url) ? 'https://' + url : url;
};
const attr = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const safe = v => JSON.stringify(v).replace(/</g, '\\u003c');

function seoHead(site, pagePath, verification) {
  const { title, description } = PAGES[pagePath];
  const ld = {
    '@context': 'https://schema.org', '@type': 'GroceryStore', additionalType: 'https://schema.org/LocalBusiness', name: NAME, alternateName: config.nameTe, description,
    url: site ? site + '/' : undefined, image: site ? site + '/og.png' : undefined, telephone: config.phone || undefined, currenciesAccepted: 'INR', priceRange: '₹',
    address: { '@type': 'PostalAddress', streetAddress: config.address, addressLocality: 'Visakhapatnam', addressRegion: 'Andhra Pradesh', postalCode: /\b\d{6}\b/.exec(config.address)?.[0], addressCountry: 'IN' },
    openingHours: /^(Mo|Tu|We|Th|Fr|Sa|Su)/.test(config.hours) ? config.hours : undefined,
  };
  const og = { type: 'website', site_name: NAME, locale: 'en_IN', title, description, ...(site && { url: site + pagePath, image: site + '/og.png', 'image:width': 1200, 'image:height': 630 }) };
  return [
    `<title>${attr(title)}</title>`,
    `<meta name="description" content="${attr(description)}">`,
    ...(verification ? [`<meta name="google-site-verification" content="${attr(verification)}">`] : []),
    ...(site ? [`<link rel="canonical" href="${attr(site + pagePath)}">`] : []),
    ...Object.entries(og).map(([k, v]) => `<meta property="og:${k}" content="${attr(v)}">`),
    `<script type="application/ld+json">${safe(ld)}</script>`,
  ].join('\n  ');
}

const robots = site => `User-agent: *\nDisallow: /admin\nDisallow: /track\nDisallow: /api/\nAllow: /api/catalog\nSitemap: ${site}/sitemap.xml\n`;
const sitemap = site => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/shop', '/credits'].map(p => `<url><loc>${attr(site + p)}</loc></url>`).join('')}</urlset>`;

module.exports = { NAME, seoHead, siteUrl, robots, sitemap };
