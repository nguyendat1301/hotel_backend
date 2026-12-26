# Lakeside Hotel API

**Node.js and Express backend for Lakeside Hotel bookings, payments, administration, and AI-assisted reservations.**

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![MySQL](https://img.shields.io/badge/MySQL-8-4479A1?style=flat-square&logo=mysql&logoColor=white)](https://www.mysql.com/)

[Features](#features) · [Architecture](#architecture) · [Getting started](#getting-started) · [API overview](#api-overview) · [Migrations & tests](#migrations-and-testing) · [Scripts](#available-scripts)

---

## Overview

`hotel-back` is the Express 5 REST API powering the Lakeside Hotel platform. It handles authentication, room inventory, multi-room bookings, manual and SePay online payments, automated unpaid booking cancellation, transactional emails, image uploads, and a Gemini-powered booking chatbot. MySQL is accessed through `mysql2/promise` using layered routes, controllers, services, and repositories.

The React web application and admin dashboard live in [`hotel-admin`](../hotel-admin).

## Features

- **Authentication & security:** Email/password and Google OAuth sign-in, rotating refresh tokens in `HttpOnly` cookies, CSRF protection on cookie-authenticated write routes, role-based access control (`ADMIN`), and per-endpoint rate limiting.
- **Bookings & inventory:** Multi-room availability search, transactional booking creation with row locks (`FOR UPDATE`), customer schema validation, per-user unpaid booking limits, and controlled status transitions (`booked` → `checked_in` → `checked_out`, or `booked` → `cancelled`).
- **Manual payments & admin reconciliation:** Server-calculated deposit/full amounts (`DEPOSIT_PERCENT`), `PENDING`-first payment records (only `PAID` rows count toward collected revenue and dashboard KPIs), post-booking bank transfer instructions with VietQR URLs (`<PREFIX><bookingId>`), and admin-only confirmation, rejection, and `pay-full` endpoints.
- **SePay Payment Gateway:** Hosted checkout form signing (`base64(HMAC-SHA256)` via built-in `crypto`), constant-time `X-Secret-Key` IPN verification, idempotent transaction locking, read-only return status lookup, and optional IP allowlisting.
- **Automated unpaid cancellation job:** Hourly background job (with `UNPAID_JOB_DRY_RUN` support) that expires stale SePay `PENDING` sessions, cancels overdue unpaid bookings without mutating `room.status`, and marks their pending payments `FAILED`.
- **Transactional emails:** HTML-escaped booking confirmation emails (with plain-text bank transfer instructions when unpaid) and non-blocking payment receipt emails sent after commit for SePay IPN, admin confirmation, and `pay-full`.
- **AI chatbot & booking proposals:** Gemini function tools for live availability, room types, scored hotel policies/FAQs, two-step booking proposals (`userId:sessionId`, 15-minute TTL), and authenticated booking drafts that temporarily hold rooms and re-verify prices at confirmation.

## Tech stack

| Area | Technologies |
| --- | --- |
| Runtime & API | Node.js 18+, Express 5 |
| Database | MySQL 8 (`mysql2/promise`), numbered SQL migrations |
| Security & Auth | JWT, `bcryptjs`, `google-auth-library`, `cookie-parser`, `express-rate-limit` |
| Payments | VietQR instructions, SePay Payment Gateway (native `crypto` HMAC-SHA256) |
| AI Chatbot | Google Gemini API (`@google/genai`) |
| Media & Email | Cloudinary, Multer, Nodemailer |
| Testing | Node.js built-in test runner (`node --test`) |

## Architecture

```text
hotel-back/
├── server.js          Express setup, middleware, route mounting, hourly unpaid job
├── routes/            HTTP route definitions (auth, bookings, sepay, chatbot, admin)
├── controllers/       Request validation and HTTP response mapping
├── services/          Business logic, transactions, SePay, Gemini, email
├── repositories/      Parameterized MySQL queries and FOR UPDATE locks
├── middleware/        JWT auth, optional auth, RBAC, CSRF, rate limiters, uploads
├── utils/             Date-only helpers, payment amounts/instructions, SePay signing
├── migrations/        Numbered SQL migrations (000–006) and rollback scripts
├── scripts/           Migration runner, demo seed, KB ingestion, copy-DB tests
├── data/              Static hotel policies and FAQ knowledge chunks
└── tests/             Automated unit and mock-DB tests
```

## Getting started

### Requirements

- Node.js 18 or later and npm
- MySQL 8.0 (or compatible MariaDB)
- Optional credentials depending on enabled features: Gemini API key, Google OAuth client ID, Cloudinary, SMTP email, SePay Payment Gateway sandbox/live keys

### Install and configure

```bash
npm install
```

Copy `.env.example` to `.env` and fill in your local values:

```powershell
Copy-Item .env.example .env
```

| Variable(s) | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT` | MySQL connection and pool settings |
| `PORT_Server`, `FRONTEND_URL` | API port (e.g. `5000`) and allowed CORS origin |
| `JWT_SECRET`, `NODE_ENV`, `AUTH_COOKIE_SECURE`, `AUTH_COOKIE_SAME_SITE` | Token signing and cookie security flags |
| `DEPOSIT_PERCENT`, `UNPAID_HOLD_HOURS`, `PENDING_GRACE_HOURS`, `MAX_UNPAID_BOOKINGS_PER_USER` | Booking deposit, hold window (default `48`h), and unpaid booking cap |
| `UNPAID_JOB_DRY_RUN` | Set `true` to log cancellation candidates without modifying bookings |
| `BANK_BIN`, `BANK_ACCOUNT_NO`, `BANK_ACCOUNT_NAME`, `PAYMENT_REF_PREFIX` | Bank transfer instructions and VietQR generation |
| `SEPAY_PG_ENV`, `SEPAY_PG_MERCHANT_ID`, `SEPAY_PG_SECRET_KEY`, `SEPAY_PG_IPN_SECRET_KEY`, `SEPAY_PG_RETURN_URL`, `SEPAY_PG_EXPIRE_MINUTES`, `SEPAY_PG_IPN_ALLOWLIST` | SePay Payment Gateway checkout signing, independent IPN secret verification, return URL, expiry, and optional outbound IP allowlist |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `CHATBOT_MAX_RETRIES`, `CHATBOT_TIMEOUT_MS` | Gemini chatbot and RAG configuration |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth sign-in |
| `EMAIL_USER`, `EMAIL_PASS` | SMTP credentials for confirmation, receipt, and reset emails |
| `CLOUD_NAME`, `API_KEY`, `API_SECRET` | Cloudinary image uploads |
| `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD` | Demo admin account for `npm run db:seed-demo` (`*_demo` DB only) |

> [!WARNING]
> Starting the server with `UNPAID_JOB_DRY_RUN` set to anything other than `true` executes the unpaid booking cancellation job immediately on boot. Keep `UNPAID_JOB_DRY_RUN=true` on the first run against an existing database until you verify the candidate list.

> [!NOTE]
> SePay Payment Gateway uses two independent secrets: `SEPAY_PG_SECRET_KEY` signs the checkout form, and `SEPAY_PG_IPN_SECRET_KEY` verifies the `X-Secret-Key` header on incoming IPNs. For local sandbox testing, expose the API with `ngrok http 5000` and configure `https://<domain>.ngrok-free.dev/api/payments/sepay/ipn` in SePay Merchant Admin.

### Database setup

Create a fresh database and apply migrations `000` through `006`:

```sql
CREATE DATABASE hotel_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

```bash
npm run db:migrate
```

Optional demo data (restricted to databases ending in `_demo`) and chatbot knowledge ingestion:

```bash
npm run db:seed-demo
npm run ingest
```

### Run the API

```bash
# Development (Nodemon)
npm run dev

# Production
npm start
```

The API listens on `http://localhost:<PORT_Server>` with all routes mounted under `/api`.

## API overview

| Area | Endpoints (prefixed with `/api`) | Access |
| --- | --- | --- |
| Auth | `POST /register`, `/login`, `/google-login`, `/refresh`, `/logout`, `/forgot-password`, `/reset-password`; `GET /profile`, `PUT /profile` | Public or authenticated |
| Rooms & Types | `GET /rooms`, `/rooms/:id`, `/room-types`, `/room-types/search`, `/room-types/:id`; `POST`/`PUT`/`DELETE` mutations | Reads public; writes admin |
| Bookings | `GET /bookings/available-rooms`; `POST /bookings`; `GET /bookings/my-bookings`; `GET /bookings/:id/payment-instructions`; `PUT /bookings/:id/status`; `GET /bookings`, `/bookings/dashboard/report`; `POST /bookings/:id/payments/:paymentId/confirm`, `/reject`; `POST /bookings/:id/pay-full`; `DELETE /bookings/:id` | Availability public; owner/admin scoped; payment confirmation and reports admin |
| SePay PG | `POST /payments/sepay/create`; `POST /payments/sepay/ipn`; `GET /payments/sepay/result` | Create authenticated owner; IPN verified by `X-Secret-Key`; result public read-only by invoice |
| Customers & Users | `/customers`, `/customers/:id`; `/users`, `/users/:id` | Admin |
| Chatbot & AI Drafts | `GET /chatbot/knowledge`; `POST /chatbot`; `POST /chatbot/ingest`, `GET /chatbot/stats`; `POST /ai/booking-proposals/:id/confirm`; `POST /ai/booking-drafts`, `GET /ai/booking-drafts/:id`, `POST /ai/booking-drafts/:id/confirm`, `/cancel` | Knowledge/chat public (rate-limited); drafts/proposals authenticated; ingest/stats admin |

## Migrations and testing

- **Migrations (`migrations/`):** Applied in numeric order (`000_core_schema.sql` through `006_payment_legacy_status.sql`) and tracked in `schema_migrations`. Rollback scripts for `004`–`006` live in `migrations/rollback/`.
- **Automated unit tests (no live Gemini calls):**

```powershell
$env:GEMINI_API_KEY = ''
npm test
```

- **Copy-DB verification scripts:** `scripts/test-payment-migration-copy.js`, `scripts/test-payment-migrations-005-006-copy.js`, and `scripts/test-unpaid-job-copy.js` run only against databases ending in `_copy` or `_test` and different from `DB_NAME`.

## Available scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the API server with Nodemon |
| `npm start` | Start the API server |
| `npm test` | Run the full automated backend test suite |
| `npm run test:chatbot` | Run targeted chatbot unit tests |
| `npm run db:migrate` | Apply pending numbered SQL migrations |
| `npm run db:seed-demo` | Seed local demo inventory and bookings (`*_demo` DB only) |
| `npm run ingest` | Ingest static hotel knowledge into Gemini embeddings |
