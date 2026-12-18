# Design

## Brief
Neighbourhood kirana shop. Customers order online, the shop packs, a Rapido captain delivers.
Audience: local households on cheap Android phones. Job: get a grocery list to the shop fast.

## Concept: a hypermarket shelf with a kirana list
- Layout asked for by the shop: like Lulu Hypermarket's online store. Search header, category bar,
  breadcrumb, banner, filter column, sort, photo cards with a "+" button. Own name and colours.
- Kept from the first design: the cart drawer is the handwritten grocery list, stamped when sent.
- Range: 200 general-store items in 14 aisles (no fruit or vegetables), with North Andhra items
  such as Anakapalle jaggery, Palasa cashew and Araku coffee. The grid shows 40, then "Show more".
- No invented discounts: a strikethrough price and "% OFF" show only if a product has an `mrp`.

## System
- Palette: green #0A5C38 and #128A50, turmeric #FFC62B, stamp red #C8251D, white cards.
- Type: Anek Telugu (Telugu + Latin), Kalam for handwriting on the list.
- Premium layer (reference: Skylance-style animated storefronts): full-bleed dark-green hero with a Fraunces serif
  headline, three floating product discs with mouse parallax, a turmeric brand marquee, glass header, soft cards.
- Motion: CSS only (plus pointer parallax and one picture-to-cart flight). Scroll reveals use CSS scroll-driven
  animation, so browsers without it simply show the content. All of it is off with reduced motion.
- Dashboard: sidebar app family (navy, orange, white cards).
- Sizes: like Instamart and Blinkit, one card per product. A product with several sizes shows "N sizes"; opening it lists
  each size with its own price and add button. Each size is still its own line in the cart and the order.
