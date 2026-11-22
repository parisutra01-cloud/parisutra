# PARISUTRA E-commerce (MERN)

Premium laces & trims storefront with admin panel — Phase 1 (retail core).

## Stack

- **Client:** React + Vite + Tailwind CSS
- **Server:** Node.js + Express + MongoDB (Mongoose)
- **Planned:** Vercel deploy, Cloudinary media, Razorpay payments

## Prerequisites

- Node.js 18+
- MongoDB (local or [MongoDB Atlas](https://www.mongodb.com/atlas))

## Setup

```bash
cp .env.example server/.env
# Edit server/.env: MONGODB_URI (Atlas or local), JWT_SECRET

npm install
# Optional, local database only: see "Seeding a local database" below
npm run dev
```

### Seeding a local database

`npm run seed` is **destructive**: it deletes **all orders, products and categories** in the target
database, then inserts sample categories, products, CMS content and an admin user. It refuses to run
unless all of the following are true. The checks happen before any database connection is opened.

- `ALLOW_DESTRUCTIVE_SEED=true` is set **on the command line**. The value must be exactly `true`, and the
  setting is ignored if it is written in a `.env` file.
- `SEED_ADMIN_PASSWORD` is set: at least 8 characters, of your own choosing. There is no default password.
- `MONGODB_URI` points at a MongoDB on **this machine**:
  - a plain `mongodb://` URI with a single host: `localhost`, `127.x.x.x` or `[::1]`;
  - a database name that contains `dev`, `test`, `local` or `seed` as a word (for example `parisutra_dev`).

  Atlas (`mongodb+srv://`), any remote host, and any URI that can't be verified are always refused.

Example, with placeholder values:

```bash
ALLOW_DESTRUCTIVE_SEED=true \
MONGODB_URI="mongodb://127.0.0.1:27017/parisutra_dev" \
SEED_ADMIN_PASSWORD="<choose-a-local-password>" \
npm run seed
```

- **Shell values take precedence over `server/.env`.** Passing `MONGODB_URI` as above seeds the local
  database even if `server/.env` points at Atlas.
- **`SEED_ADMIN_EMAIL`** defaults to `admin@parisutra.in`.
- **An existing user with that email** is made an admin, and their password is not changed.
- **Refused runs** exit with code 2 and explain why. The password and connection string are never printed.

### Loading the sample catalog into a local database

`npm run seed:catalog -w server` upserts the six sample categories and the sample products by slug. It
deletes nothing, but it **overwrites** the price, stock, active status and other fields of any existing
product whose slug matches a sample product, and re-activates the sample categories. It is therefore
local-only, under the same rules as `npm run seed`:

- `ALLOW_DESTRUCTIVE_SEED=true` is **mandatory on the command line**. A `.env` file alone is never
  enough: the value is read before `.env` is loaded, and an `ALLOW_DESTRUCTIVE_SEED` line in any `.env`
  file is ignored.
- `MONGODB_URI` must pass the same local-database check as `npm run seed`. Atlas, remote hosts and
  unverifiable URIs are always refused.
- No admin password is needed. The catalog seed doesn't create or change any user.

Example, with placeholder values:

```bash
ALLOW_DESTRUCTIVE_SEED=true \
MONGODB_URI="mongodb://127.0.0.1:27017/parisutra_dev" \
npm run seed:catalog -w server
```

The same checks apply when the file is run directly with `node server/src/seedCatalog.js`. Refused runs
exit with code 2 before any database connection is opened.

**MongoDB Atlas:** step-by-step guide in [docs/MONGODB-ATLAS.md](docs/MONGODB-ATLAS.md).

- Storefront: http://localhost:5173  
- API: http://localhost:5050 (5050 avoids macOS AirPlay on port 5000)  
- Admin: http://localhost:5173/admin (use seed admin credentials)

## Phase 1 scope

- Home, category PLP with filters, product detail, cart
- Register / login (JWT)
- Admin: product CRUD, orders list

## Phase 2 scope

- Checkout with saved/manual address, order success page
- Account hub: orders (filter, detail, cancel), addresses, settings, notifications
- Wishlist (guest + logged-in sync), recently viewed on wishlist
- Track order (order # + email), contact form, Our Story, policy pages

## Phase 3 scope

- CMS API: banners, announcements, FAQs, homepage sections, blog posts
- Admin **Content** hub: manage all of the above + view contact messages
- Storefront: dynamic hero carousel, promo band, top bar, FAQs on contact, `/blog`
- Seed CMS: `npm run seed:cms -w server` (skips if banners already exist)

## Phase 4 scope

- **Wholesale** landing page + enquiry form; admin enquiry inbox
- **Razorpay** checkout (prepare → pay → verify); COD unchanged
- **Cloudinary** signed upload in admin (products & banners)
- **Vercel** — `vercel.json` + `api/index.js` serverless API; deploy guide: [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md)
