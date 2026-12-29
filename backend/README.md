# Backend - Chamkani Gathering Hall (Offline SQLite)

This directory contains the local SQLite database, Prisma schema, and Express API server for owner-side offline use.

---

## 1. Database Setup

For development, create or update the SQLite database from the Prisma schema:

```bash
npm run db:migrate
```

The standalone backend uses `backend/prisma/local.db` by default. When it exists and matches the current Prisma schema, the Windows desktop build makes a consistent SQLite snapshot with its data for first launch. Electron runs then use a database in `%APPDATA%\chamkani-gathering-hall-root`, so desktop data persists across app updates and is not stored under Program Files. Existing databases are never replaced during upgrades or reinstalls. Back up that whole folder to preserve both the database and JWT secrets.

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

Copy `.env.example` to `.env.local` and set two distinct JWT secrets. Generate each using the Node command shown in the example. The backend refuses to start if either secret is missing or shorter than 64 characters. Packaged desktop installs generate and retain their own secrets automatically.
