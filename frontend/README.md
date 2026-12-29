# Frontend - Chamkani Gathering Hall

This directory contains the user interface and web application for Chamkani Gathering Hall, built with Next.js 16 (App Router), React 19, and Tailwind CSS.

## Structure

```
frontend/
├── public/                # Static assets (icons, SVGs)
├── src/
│   ├── app/               # Next.js App Router (pages, layouts, route handlers)
│   ├── components/        # Reusable UI components (calendar, nav, forms, cards)
│   ├── lib/               # API clients, permissions & application helpers
│   └── middleware.ts      # Auth route guard and session middleware
├── .env.example           # Frontend environment variables template
├── next.config.ts         # Next.js configuration
├── package.json           # Frontend dependencies & scripts
├── postcss.config.mjs     # PostCSS configuration for Tailwind
├── tsconfig.json          # TypeScript configuration
└── vite.config.ts         # Vitest test runner configuration
```

## Getting Started

1. **Environment Variables**:
   Create `.env.local` in `frontend/`:
   ```env
   NEXT_PUBLIC_API_URL=http://localhost:5000/api
   ```

2. **Run Development Server**:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) to view the application.

3. **Running Tests**:
   ```bash
   npm test
   ```

4. **Production Build**:
   ```bash
   npm run build
   npm run start
   ```
