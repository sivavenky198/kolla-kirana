# Kolla Butchu Raju Kirana Shop

Online grocery store with an owner dashboard. Node 22.9+, no packages.

| Page | What |
|---|---|
| `/` and `/shop` | Storefront, cart, checkout (saves the order, then WhatsApp) |
| `/track` | Order status by order ID or phone number |
| `/admin` | Orders, Products & Prices, Inventory Alerts, Top Selling, Search Insights |

```powershell
npm start        # reads .env (ADMIN_USER, ADMIN_PASS, optional Supabase); see .env.example
npm test
npm run seed     # one time: copy products, prices and stock to Supabase
npm run build    # checks the project and writes public/missing-images-report.csv
```

Publishing: `DEPLOY.md`, then `GOOGLE_SETUP_CHECKLIST.md`.

## Where things live
- `catalog-seed.json`: the one product list (starting values). Rebuild it with `node scripts/make-seed.js` after
  editing `brands.json`, `products.json`, `batches/` or the default prices in `scripts/prices.js`.
- Orders, changes made in `/admin`, searches and uploaded photos: Supabase when `SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY` are set (tables in `supabase/schema.sql`), otherwise JSON files and `uploads/` in `data/`.
  Rebuilding the list never touches these.
- `config.json`: shop phone, address, hours, delivery fee, free-delivery limit, areas, UPI ID.

## Prices and stock
Starting prices are market-range defaults, not the shop's shelf prices. Set them in `/admin`, or **Export CSV**, edit
in Excel or Google Sheets, and **Import CSV** (all rows are checked first; one bad row changes nothing). MRP follows
the selling price until one is typed, so no discount is shown by accident. Stock is only counted for products given a
quantity; `-` in the CSV's stock column stops counting.

## Photos
In `/admin`, each product has **Upload Photo** (a phone photo is shrunk before it is sent) and **Paste Image URL**.
A product without its own pack photo shows a photo of that kind of item with a brand label, never another brand's pack;
`public/missing-images-report.csv` lists those. Photo sources are on `/credits`; some are copies of a retailer's
product pictures, so replace those with your own when you can.

## Rider booking
Rapido publishes no API a shop can call, so the owner books in the Rapido app using the copy buttons. With a delivery
partner, set `DISPATCH_URL` and `DISPATCH_KEY`; see `bookRider()` in `server.js`.
