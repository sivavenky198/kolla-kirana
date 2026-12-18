# Put the shop online for ₹0 a month (Render + Supabase)

The shop's server runs on Render's free web service. Orders, prices, stock, searches and uploaded photos are kept in a
free Supabase database, so a restart loses nothing.

## Before you publish
Open `config.json` and check: `phone`, `address`, `hours`, `upiId`, `deliveryFee`, `freeDeliveryAbove` (currently
₹499) and `deliveryBadge` ("Delivery in 15 mins" is a promise to customers).

## 1. Make the database (Supabase)
1. supabase.com > **New project**, plan **Free**, region Mumbai or Singapore.
2. **SQL Editor** > **New query** > paste all of `supabase/schema.sql` > **Run**.
3. Copy two values: **Project Settings > Data API** (Project URL) and **Project Settings > API Keys** (the **secret** key).
4. Put them in `M:\kolla-kirana\.env` as `SUPABASE_URL=...` and `SUPABASE_SERVICE_ROLE_KEY=...`, then load the products:

```powershell
cd M:\kolla-kirana; npm run seed
```

The secret key opens all your customers' data. Never commit it, send it or put it in a web page.
While `.env` holds these two values, a shop started on this computer uses the same live data.

## 2. Put the code on GitHub (private repository)
Make an empty **private** repository on github.com. Replace the name, email and GitHub user below with yours.

```powershell
cd M:\kolla-kirana; git init -b main; git config user.name "YOUR NAME"; git config user.email "YOUR EMAIL"
```
```powershell
git add -A; git commit -m "Kolla Butchu Raju Kirana Shop"
```
```powershell
git remote add origin https://github.com/YOUR-GITHUB-NAME/kolla-kirana.git; git push -u origin main
```

`.env`, `data/` and `previous/` are left out on purpose.

## 3. Create the service on Render
1. dashboard.render.com > **New** > **Blueprint** > choose the repository.
2. Paste `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, and set `ADMIN_USER` and `ADMIN_PASS` (8 characters or more,
   used nowhere else). Leave `SITE_URL` empty for now.
3. **Apply**. When it shows *Live*, open the address Render gives, then `/admin`.

## 4. Check it from your phone
Place one order, watch it appear in `/admin`, follow it on `/track`, then **Cancel order**. Restart the service in
Render (**Manual Deploy > Restart**) and check the order is still there.

## Your own web address (optional)
Service > **Settings** > **Custom Domains**, then set `SITE_URL` to `https://yourdomain` under **Environment**.
That one value updates the sitemap, robots.txt, canonical links, link previews and the Google data.
Then follow `GOOGLE_SETUP_CHECKLIST.md`.

## What free costs you
- A free Render service sleeps when nobody has visited for a while; the next visitor waits about a minute.
- Supabase pauses a free project after about a week without use. Press **Restore** in its dashboard.
- Back up now and then: **Products & Prices** > **Export CSV**.

## Keeping it safe
- Change prices and stock in `/admin`, not in the Supabase table editor: the shop reads its own copy of your changes.
- Run one instance only: the shop holds the data in memory and saves each change to Supabase.
- A restart signs the owner out; sign in again.
