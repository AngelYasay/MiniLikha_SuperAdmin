# MiniLikha Admin Management System

Full-stack admin dashboard for managing MiniLikha's 3 craft organizations (**Bead Charms**, **Crochet Products**, **Clay Figurines**), each backed by its own dedicated Supabase project plus a **Central Supabase project** for authentication, organization registry, CRM customers, staff, notifications, activity logs, and settings.

- **Frontend:** React 19 (plain JavaScript), Vite, Tailwind CSS v4, Recharts
- **Backend:** Node.js + Express (ES Modules), Zod validation, JWT authentication, bcryptjs, Multer
- **Database & Storage:** 4 Supabase PostgreSQL projects (Central + Bead Charms + Crochet Products + Clay Figurines) + `minilikha-media` Storage buckets

---

## Multi-Database Architecture

| Supabase Project | Purpose | Tables |
| --- | --- | --- |
| **Central DB** | Auth, organization registry, CRM & system settings | `admin_users`, `security_questions`, `organizations`, `customers`, `staff`, `notifications`, `app_settings`, `activity_logs` |
| **Bead Charms DB** | Bead Charms catalog, stock & sales | `product_categories`, `products`, `inventory_items`, `materials`, `transactions`, `transaction_items` |
| **Crochet Products DB** | Crochet Products catalog, stock & sales | `product_categories`, `products`, `inventory_items`, `materials`, `transactions`, `transaction_items` |
| **Clay Figurines DB** | Clay Figurines catalog, stock & sales | `product_categories`, `products`, `inventory_items`, `materials`, `transactions`, `transaction_items` |

---

## Setup Instructions

### 1. Create 4 Supabase Projects & Copy Keys
In [supabase.com](https://supabase.com), create 4 projects (e.g., `minilikha-central`, `minilikha-bead`, `minilikha-crochet`, `minilikha-clay`).

For **each** of the 4 projects:
1. Open **Project Settings → API** and copy:
   - **Project URL** (`*_URL`)
   - **service_role secret key** (`*_SERVICE_ROLE_KEY` — keep secret; used only on the Node.js server)
2. Open **Project Settings → Database → Connection string (URI)** and copy the Postgres URI (`*_DB_URL`).

### 2. Configure Environment Variables
Copy `.env.example` to `.env` (and/or `server/.env.example` to `server/.env`) and fill in all values:

```bash
cp .env.example .env
cp server/.env.example server/.env
```

Required variables:
- `PORT=4000`
- `CLIENT_ORIGIN=http://localhost:5173`
- `VITE_API_URL=/api`
- `JWT_SECRET=<random-long-secret>`
- `JWT_EXPIRES_IN=7d`
- `ADMIN_DEFAULT_EMAIL=admin@minilikha.com`
- `ADMIN_DEFAULT_PASSWORD=<your-chosen-admin-password>`
- `SUPABASE_STORAGE_BUCKET=minilikha-media`
- **Central:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`
- **Bead Charms:** `SUPABASE_BEAD_URL`, `SUPABASE_BEAD_SERVICE_ROLE_KEY`, `SUPABASE_BEAD_DB_URL`
- **Crochet Products:** `SUPABASE_CROCHET_URL`, `SUPABASE_CROCHET_SERVICE_ROLE_KEY`, `SUPABASE_CROCHET_DB_URL`
- **Clay Figurines:** `SUPABASE_CLAY_URL`, `SUPABASE_CLAY_SERVICE_ROLE_KEY`, `SUPABASE_CLAY_DB_URL`

### 3. Install Dependencies
```bash
npm install
npm --prefix server install
```

### 4. Initialize All 4 Supabase Databases & Storage Buckets
Run the automated setup script:

```bash
npm run db:setup
```

This connects to all 4 databases, applies `supabase/migrations/001_central.sql` + `supabase/seed.sql` + admin/security-question seeding on Central, applies `supabase/migrations/002_org.sql` on Bead/Crochet/Clay, creates `minilikha-media` buckets on all 4 projects, and prints a pass/fail verification report for every table.

### 5. Run the App (Frontend + Backend)
```bash
npm run dev
```

- Frontend (Vite): `http://localhost:5173` (proxies `/api` → `http://localhost:4000`)
- Backend (Express): `http://localhost:4000` (`GET /api/health` shows connection status for `central`, `bead`, `crochet`, and `clay`)
