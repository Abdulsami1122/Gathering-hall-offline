# Chamkani Gathering Hall

A hall booking and event management platform built with Next.js 16, Express, Prisma, SQLite, Electron, and Tailwind CSS.

## Project Structure

The project is cleanly split into two dedicated directories:

```
Gathering-Hall-offline/
├── frontend/             # Next.js 16 web application, UI components, and pages
│   ├── public/           # Static public assets
│   ├── src/
│   │   ├── app/          # App Router pages and layouts
│   │   ├── components/   # UI components
│   │   ├── lib/          # API clients, permissions & application helpers
│   │   └── middleware.ts # Route guard middleware
│   ├── package.json      # Frontend package configuration
│   └── README.md         # Frontend documentation
│
├── backend/              # Express API and local SQLite database
│   ├── src/
│   │   └── server.ts     # Backend HTTP API server (Port 5000)
│   ├── prisma/           # SQLite schema and local database
│   ├── package.json      # Backend package configuration
│   └── README.md         # Backend server and setup documentation
│
├── package.json          # Root workspace configuration
└── README.md             # Project overview
```

## Quick Start

### 1. Initialize the local database
```bash
npm run db:migrate
```

### 2. Running the Applications

#### Running from Root:
```bash
# Start Frontend (http://localhost:3000)
npm run dev

# Start Backend API Server (http://localhost:5000)
npm run start:backend
# or in development mode
npm run dev:backend

# Run unit tests
npm test

# Build for production
npm run build
```

#### Running Directly from Folders:
* **Frontend**:
  ```bash
  cd frontend
  npm run dev
  ```
* **Backend**:
  ```bash
  cd backend
  npm start
  # or
  npm run dev
  ```
