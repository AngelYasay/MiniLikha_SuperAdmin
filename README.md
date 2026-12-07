# MiniLikha SuperAdmin Dashboard

Full-stack operations and analytics console for managing MiniLikha's 3 craft organizations (**Bead Charms**, **Crochet Products**, and **Clay Figurines**), powered by a Central Supabase PostgreSQL project synchronized two-way with each organization's dedicated Supabase database.

- **Frontend:** React 19, Vite 8, Tailwind CSS v4, Recharts 3
- **Backend:** Node.js + Express 4 (ES Modules), PostgreSQL (`pg`), Supabase (`@supabase/supabase-js`, Realtime, Storage `minilikha-media`), Zod, JWT (`jsonwebtoken`), `bcryptjs`, Multer, Nodemailer

---

## Core Features

- **Global & Organization Dashboards:** Real-time revenue, orders, stock health, sales-by-organization charts, and per-organization console views (`Bead Charms`, `Crochet Products`, `Clay Figurines`).
- **Organizations Management:** Create, edit, theme, and manage organization profiles, tax rates, low-stock thresholds, and storage-backed cover images.
- **Product Catalog & Source-Org Details:** Filter/sort across organizations and categories, and click any product row to open a read-only detail modal displaying central pricing/stock metrics, sales history, and live source-organization fields via `GET /api/products/:id/details` (including Bead Charms catalog metadata, Crochet `product_management` + `finished_goods` variations, and Clay Figurines availability/category).
- **Inventory & Raw Materials Tracking:** Monitor finished-good stock and raw materials with threshold-based low-stock status badges and automatic notification triggers.
- **Transactions & Auto-Invoicing:** View and record sales transactions with sequence-based invoice numbering (`next_invoice_number`) and automatic stock deduction triggers (`transaction_items`).
- **Customer Directory (Read-Only):** Search and filter synced CRM customers, inspect linked organizations and per-customer order history in a detail modal, and export CSV reports.
- **Staff & Permissions Management:** Manage staff roles, organization assignments, and module-level permissions synchronized with organization databases.
- **Reports & Exports:** Interactive revenue/division analytics with CSV downloads and printable report previews.
- **Real-Time Notifications, Activity Logs & Settings:** Live Server-Sent Events (`/api/events`) backed by Supabase Realtime + multi-DB polling/write-back, global/per-org business rules, theme presets, configurable idle session timeout, and encrypted 5-question password recovery.

---

## Database & Sync Architecture

### Central Supabase Database (`SUPABASE_DB_URL`)

Core business tables live in `public`, while internal admin/configuration/audit tables live in the private `minilikha_internal` schema (accessed by the Node backend via `server/lib/internalDb.js` and `SECURITY DEFINER` triggers):

| Schema | Table | Purpose |
| --- | --- | --- |
| `public` | `organizations` | Organization registry (`Bead Charms`, `Crochet Products`, `Clay Figurines`) & cached counts |
| `public` | `product_categories` | Per-organization product categories |
| `public` | `products` | Unified product catalog synced from/to org databases |
| `public` | `inventory_items` | Inventory stock levels & reorder tracking |
| `public` | `raw_materials` | Raw materials stock & supplier tracking |
| `public` | `customers` | Multi-org CRM customer profiles & order totals |
| `public` | `transactions` | Sales invoices & payment/order statuses |
| `public` | `transaction_items` | Line-item breakdown per transaction |
| `public` | `staff` | Staff directory, roles & org permissions |
| `minilikha_internal` | `admin_users` | Super Admin accounts & encrypted `security_questions` JSONB |
| `minilikha_internal` | `app_settings` | Global & per-org business rules, theme, session timeout & email alert preferences |
| `minilikha_internal` | `notifications` | System alerts (low stock, new sales, staff updates) |
| `minilikha_internal` | `activity_logs` | Admin & sync activity feed |
| `minilikha_internal` | `_schema_migrations` | Applied SQL migration & seed checksums |

Authentication session revocation/idle timeouts (`server/middleware/auth.js`) and recovery attempt rate-limiting (`server/lib/recoveryRateLimit.js`) are handled in memory on the backend.

### Multi-Database Two-Way Sync (`server/lib/orgSync.js`)

| Organization Key | Source Supabase Project | Synced Entities |
| --- | --- | --- |
| `bead` (**Bead Charms**) | `SUPABASE_BEAD_*` | Categories, products, inventory, orders, customers, staff |
| `crochet` (**Crochet Products**) | `SUPABASE_CROCHET_*` | `product_management`, `finished_goods` variations, raw materials, customers, orders, staff |
| `clay` (**Clay Figurines**) | `SUPABASE_CLAY_*` | Categories, products, stock/availability, orders, customers, staff |

Media uploads are stored in the `minilikha-media` Storage bucket (`SUPABASE_STORAGE_BUCKET`).

---

## Project Structure

```text
├── src/                    # React 19 frontend (pages, topbar, API client, theme/settings)
│   ├── api/                # REST API fetch wrappers (sessionStorage JWT auth)
│   ├── pages/              # Dashboard, OrgDashboard, Organizations, Products, Inventory,
│   │                       # Transactions, Customers, Reports, Staff, Notifications, Settings, Login
│   └── topbar/             # SearchBox, NotificationBell, UserMenu, LogoutDialog
├── server/                 # Express 4 backend (ES Modules)
│   ├── controllers/        # Route handlers for auth, orgs, products, inventory, sales, staff, settings
│   ├── lib/                # internalDb.js, orgSync.js, startupCheck.js, realtime.js, securityCrypto.js, mailer.js
│   ├── middleware/         # In-memory session + JWT auth, Zod validation, error handling
│   ├── routes/             # /api/* Express routers
│   ├── scripts/            # dbSetup.js, dbVerify.js, testTwoWaySync.js, testMultiDbSync.js
│   └── validation/         # Zod request schemas
└── supabase/
    ├── migrations/         # Ordered SQL migrations (001 through 018)
    └── seed.sql            # Default 3 organizations & initial global settings
```

---

## Setup & Running Locally

### 1. Prerequisites
- Node.js (v20+ recommended)
- 4 Supabase projects: **Central**, **Bead Charms**, **Crochet Products**, and **Clay Figurines**

### 2. Configure Environment Variables
Copy the placeholder templates and fill in your credentials locally (`.env*` files are git-ignored and must never be committed):

```bash
cp .env.example .env
cp server/.env.example server/.env
```

Required variables:
- **App & Auth:** `PORT=4000`, `CLIENT_ORIGIN=http://localhost:5173`, `VITE_API_URL=/api`, `JWT_SECRET`, `JWT_EXPIRES_IN=7d`, `ADMIN_DEFAULT_EMAIL`, `ADMIN_DEFAULT_PASSWORD`, `SECURITY_ANSWERS_ENCRYPTION_KEY` (64-hex / 32-byte key in `server/.env`)
- **Central Supabase:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `SUPABASE_STORAGE_BUCKET=minilikha-media`
- **Bead Charms Supabase:** `SUPABASE_BEAD_URL`, `SUPABASE_BEAD_SERVICE_ROLE_KEY`, `SUPABASE_BEAD_DB_URL`
- **Crochet Products Supabase:** `SUPABASE_CROCHET_URL`, `SUPABASE_CROCHET_SERVICE_ROLE_KEY`, `SUPABASE_CROCHET_DB_URL`
- **Clay Figurines Supabase:** `SUPABASE_CLAY_URL`, `SUPABASE_CLAY_SERVICE_ROLE_KEY`, `SUPABASE_CLAY_DB_URL`
- **Optional Email Alerts:** `SMTP_URL` or `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_TO`

### 3. Install Dependencies

```bash
npm install
npm --prefix server install
```

### 4. Initialize Databases & Storage

```bash
npm run db:setup
```

Runs idempotent migrations (`001`–`018`), seeds the default organizations/settings/admin security questions, verifies both `public` and `minilikha_internal` schemas plus `minilikha-media` storage, and triggers an initial org sync.

### 5. Start Development Servers

```bash
npm run dev
```

- **Frontend (Vite):** `http://localhost:5173` (proxies `/api` to `http://127.0.0.1:4000`)
- **Backend (Express with `node --watch`):** `http://localhost:4000` (`GET /api/health` reports service status)

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run Vite client and Express API server concurrently |
| `npm run client` | Run Vite frontend dev server only |
| `npm run server` | Run Express backend (`node --watch index.js`) only |
| `npm run build` | Build production frontend bundle to `dist/` |
| `npm run preview` | Preview built frontend bundle |
| `npm run db:setup` | Apply migrations, run startup checks, and sync organizations |
| `npm run db:verify` | Run 14-point database, trigger, encryption, and storage verification |
| `npm run test:sync` | Run two-way sync, SSE broadcast, and org-scoping integration suite (with `npm run server` running) |
| `npm run test:multidb` | Run live multi-DB image mirror & write-back E2E check |
