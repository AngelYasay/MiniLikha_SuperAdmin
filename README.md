<div align="center">
 
# MiniLikha Admin Dashboard
 
**A multi-organization admin system for handmade-crafts businesses: products, inventory, sales, customers, staff and reports in one place.**
 
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=nodedotjs&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white)
 
</div>
 
---
 
## Overview
 
MiniLikha Admin Dashboard lets a Super Admin manage several small craft organizations from a single system. The current organizations are **Bead Charms**, **Crochet Products** and **Clay Figurines**. Every change (new products, stock updates, sales, staff, images) is saved to a Supabase database through a Node.js API, and what the Super Admin sees stays in sync with what each organization sees.
 
## Features
 
| Area | What you can do |
|---|---|
| **Dashboard** | Sales, orders, stock and customer stats with charts, across all organizations or one at a time |
| **Organizations** | Add, edit, activate or deactivate organizations; per-organization tax rate, low-stock threshold, cover image and store link |
| **Products** | Full product catalog with categories, images, cost and retail price, stock status, search, filters and pagination |
| **Inventory** | Track finished products and raw materials, reorder points, and low or out-of-stock status |
| **Sales Management** | Record and review transactions with status, customer, items and totals adjusted by each organization's tax rate |
| **Customers** | Customer records with their organizations, order counts and totals |
| **Sales Report** | Drill through year, quarter, month, day and individual orders; date-filtered reports, previews and CSV exports |
| **Staff** | Staff profiles, roles (Super Admin, Manager, Inventory Clerk, Cashier, Staff) and per-module view / edit / delete permissions |
| **Notifications** | Bell and full page. Click one to jump to the related record, which is highlighted. Swipe to delete, or delete all |
| **Activity Logs** | Recent admin activity. Swipe to delete, or delete all |
| **Settings** | Profile and avatar, password change, security questions for password recovery, business details, system preferences (landing page, session timeout, date format, timezone), organization store links |
| **Themes** | Six color themes and a glass or solid surface mode |
| **Polish** | Skeleton loaders, toasts, confirmation dialogs, responsive layout |
 
## Tech Stack
 
- **Frontend:** React, Vite, Tailwind CSS v4, Recharts
- **Backend:** Node.js, Express
- **Database and storage:** Supabase (PostgreSQL, Storage, Realtime)
 
## Getting Started
 
### Prerequisites
 
- [Node.js](https://nodejs.org/) 20 or newer
- A free [Supabase](https://supabase.com/) project
 
### 1. Clone and install
 
```bash
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>
npm install
cd server && npm install && cd ..
```
 
### 2. Configure environment variables
 
Copy the example files and fill in your Supabase details:
 
```bash
cp .env.example .env
cp server/.env.example server/.env
```
 
| Variable | Where | Description |
|---|---|---|
| `VITE_API_URL` | `.env` | URL of the Node API (for example `http://localhost:4000`) |
| `SUPABASE_URL` | `server/.env` | Your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | `server/.env` | Service role key. **Server only. Never expose it in the frontend.** |
| `JWT_SECRET` | `server/.env` | Long random string used to sign login tokens |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `server/.env` | Credentials for the first Super Admin account |

 
### 3. Set up the database
 
Run the migration and seed files in `supabase/` (SQL editor in Supabase, or the setup script if your copy includes it):
 
```bash
npm run db:setup
```
 
This creates the tables, security policies, storage bucket and the three starting organizations.

### Organization staff and customer sync

The backend performs a one-way import from the three organizations and reconciles every 60 seconds. It also subscribes to their configured Realtime source tables. Apply `supabase/migrations/020_one_way_person_sync.sql` to the MiniLikha database before starting the updated backend. The backend credentials must stay in `server/.env` (or its server deployment environment), never in frontend variables:

- Central database: `SUPABASE_DB_URL`
- Each source: existing `SUPABASE_<ORG>_DB_URL`, `SUPABASE_<ORG>_URL`, and `SUPABASE_<ORG>_SERVICE_ROLE_KEY` variables, where `<ORG>` is `BEAD`, `CROCHET`, or `CLAY`.

The source-to-organization and source-field mappings are maintained in `server/config/personSync.js`:

| Organization | Source table(s) | Central mapping |
|---|---|---|
| Bead Charms | `public.users` | `id`, `name`, `email`, `phone`, `role`, `status`, `avatar`; `role = customer` maps to customers, other roles to staff |
| Crochet Products | `public.staff_management`, `public.customer_management` | Staff: `staff_id`, `staff_code`, `full_name`, `email`, `contact_number`, `staff_address`, `position`; customers: `customer_id`, `customer_name`, `customer_email`, `customer_number`, `total_orders`, `total_spent`, `last_order` |
| Clay Figurines | `public.staff`, `public.customers` | Staff: `staff_id` is the confirmed display name and ID, `position`, `employment_status`, `created_at`; customers: `id`, `full_name`, `email`, `phone_number` |

Password fields are not selected or copied. The sync writes only to the MiniLikha database; it never writes staff/customer changes back to organization databases. A full people sync can be triggered with authenticated `POST /api/sync/people`. If the backend cannot add source tables to the `supabase_realtime` publication, enable Realtime for Bead `users`, Crochet `staff_management` and `customer_management`, and Clay `staff` and `customers` in each organization's Supabase dashboard. The sync will log publication setup errors to the backend logs.
 
### 4. Run the app
 
```bash
npm run dev
```
 
The frontend runs at `http://localhost:5173` and the API at `http://localhost:4000`.
 
## Project Structure
 
```
.
├── src/
│   ├── pages/          # Dashboard, Organizations, Products, Inventory, Transactions,
│   │                   # Customers, Reports, Staff, Notifications, Settings, Login
│   ├── topbar/         # Search, notification bell, user menu, logout dialog
│   ├── App.*           # App state, routing between pages, session handling
│   ├── Layout.*        # Sidebar and topbar shell
│   ├── Skeleton.*      # Skeleton loaders
│   ├── settings.*      # Business and system preference helpers
│   ├── theme.*         # Color themes and surface mode
│   └── index.css       # Tailwind and design tokens
├── server/             # Node.js + Express API
├── supabase/           # SQL migrations and seed data
└── index.html
```
 
## Scripts
 
| Command | What it does |
|---|---|
| `npm run dev` | Starts the frontend and the API together |
| `npm run build` | Builds the frontend for production |
| `npm run preview` | Previews the production build locally |
| `npm run db:setup` | Applies the database schema and seed data |
 
## Security Notes
 
- The Supabase **service role key** stays on the server only.
- Row Level Security is enabled on every table.
- Change the default admin credentials before deploying.
- Passwords are stored hashed, never in plain text.
 
## Roadmap
 
- [ ] Email notifications and daily summary reports
- [ ] Automatic low-stock notifications
- [ ] Invoice numbers generated from the saved invoice prefix
- [ ] Per-organization logins with role-based access
 
 

---
 
<div align="center">Made with care for MiniLikha handmade crafts.</div>
 