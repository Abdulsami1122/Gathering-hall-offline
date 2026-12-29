# Backend - Chamkani Gathering Hall (Offline SQLite)

This directory contains the local SQLite database, Prisma schema, and Express API server for owner-side offline use.

---

## 1. Database Setup

The SQLite database is created and updated from the Prisma schema:

```bash
npm run db:migrate
```

The database file is `backend/prisma/local.db`.

---

## 2. Access

Accounts are owner/staff accounts stored locally. Super-admin and platform-plan features are not used in the offline owner application.

---

## 3. Running the Backend Server

```bash
# Production mode
npm start

# Development mode (auto-reload on changes)
npm run dev
```

The backend server runs on **`http://localhost:5000`** with the following endpoints:
* **`GET /`**: Server status
* **`GET /api/health`**: Real-time database health check
* **`POST /api/auth/login`**: Authenticate an owner or staff account
* **`GET /api/auth/me`**: Returns authenticated user profile (Bearer token required)
* **`GET /api/bookings`**: List recent bookings with customer information
* **`GET /api/customers`**: List all customers
* **`GET /api/availability?date=YYYY-MM-DD`**: Check slot availability for any date

---

## 4. Environment Variables (`.env`)

The `.env` and `.env.local` files in `backend/` are pre-configured:
* **Database**: `DATABASE_URL="file:./prisma/local.db"`
* **JWT Secrets**: Set strong local values in `.env.local`.
