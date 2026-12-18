-- Run once: Supabase dashboard > SQL Editor > New query > paste all of this > Run. Safe to run again.

-- Change prices and stock in the shop's /admin page, not in the table editor:
-- the readable columns are written by the shop, and it reads the owner's changes back from `edited`.
create table if not exists public.products (
  id            text primary key,
  card          text not null,
  brand         text not null default '',
  name          text not null,
  category      text not null,
  subcategory   text not null default '',
  pack_size     text not null,
  mrp           integer,                       -- empty until the owner types a real MRP
  selling_price integer not null,
  stock_qty     integer,                       -- empty = not counted
  in_stock      boolean not null default true,
  image_url     text not null default '',
  veg           smallint not null default 0,
  hidden        boolean not null default false,
  edited        jsonb,                         -- what the owner changed in /admin
  added         jsonb                          -- a product the owner added in /admin
);

create table if not exists public.orders (
  id            text primary key,
  customer_name text not null,
  phone         text not null,
  address       text not null,
  notes         text not null default '',
  items         jsonb not null,
  total_inr     integer not null,
  status        text not null,
  created_at    timestamptz not null,
  updated_at    timestamptz not null default now(),
  details       jsonb not null                 -- the whole order, as the shop reads it back
);

create table if not exists public.search_logs (
  id            bigint generated always as identity primary key,
  query         text not null,
  results_count integer not null,
  created_at    timestamptz not null default now()
);

-- Orders hold names, phones and addresses: only the shop's server (secret key) may touch these tables.
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.search_logs enable row level security;
revoke all on public.products, public.orders, public.search_logs from anon, authenticated;
grant select, insert, update, delete on public.products, public.orders, public.search_logs to service_role;

-- Photos uploaded from /admin. Public so customers' browsers can show them; only the server can upload.
insert into storage.buckets (id, name, public) values ('product-photos', 'product-photos', true)
on conflict (id) do nothing;
