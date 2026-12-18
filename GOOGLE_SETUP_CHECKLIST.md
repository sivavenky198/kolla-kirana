# Google setup: copy and paste

Do this after the site is live. `YOUR-ADDRESS` means your web address, for example `https://kolla-kirana.onrender.com`
(use the one you actually got).

## Google Business Profile (business.google.com)
A listing named **"Kolla Butchi Raju Super Market"** already shows on Google. Claim and **edit that one**; do not make
a second listing. Google expects the name on the profile to match your signboard, and it may ask you to verify again
after a name change. If the board still says "Super Market", change the board or keep that name on Google.

| Field | Value |
|---|---|
| Business name | `Kolla Butchu Raju Kirana Shop` |
| Primary category | `Grocery store` |
| Address | `10-47-41, Kanithi Rd, Gajuwaka, Visakhapatnam, Andhra Pradesh 530026` |
| Phone | `+91 92475 75532` |
| Website | `YOUR-ADDRESS` |
| Hours | Enter your opening time; closing time is 10 PM |

Description:

```
Kolla Butchu Raju Kirana Shop is a neighbourhood grocery store in Gajuwaka, Visakhapatnam. We sell rice, dals, atta, oils, spices, dairy, snacks, drinks, household cleaning and personal care items. Order online or on WhatsApp and we pack your order and send it to your door with a Rapido rider.
```

Add photos of the shop front, the signboard and the shelves.

## Google Search Console (search.google.com/search-console)
1. **Add property** > **URL prefix** > `YOUR-ADDRESS`
2. Choose **HTML tag**, copy only the value inside `content="..."`, and in Render add the environment variable
   `GOOGLE_SITE_VERIFICATION` with that value. After the redeploy press **Verify**.
3. **Sitemaps** > submit: `YOUR-ADDRESS/sitemap.xml`
4. **URL inspection** > paste `YOUR-ADDRESS/` > **Request indexing**. Repeat for `YOUR-ADDRESS/shop`.

Showing up for your shop name usually takes days to weeks. The Business Profile matters most for people nearby.

## Check once
- `YOUR-ADDRESS/robots.txt` lists your sitemap with the right address.
- Send `YOUR-ADDRESS` to yourself on WhatsApp: the preview shows the shop name and picture.
