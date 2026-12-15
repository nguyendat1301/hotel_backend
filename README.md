# Lakeside Hotel API

**Backend API for hotel bookings, administration, and customer support.**

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-5-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![MySQL](https://img.shields.io/badge/MySQL-8-4479A1?style=flat-square&logo=mysql&logoColor=white)](https://www.mysql.com/)

[Features](#features) · [Architecture](#architecture) · [Getting started](#getting-started) · [API overview](#api-overview) · [Scripts](#available-scripts)

---

## Overview

`hotel-back` is the Node.js and Express API for the Lakeside Hotel booking platform. It provides authentication, room and reservation management, customer and staff administration, email notifications, image uploads, a Gemini-powered chatbot, and authenticated AI booking drafts. MySQL is accessed through `mysql2` using repository and service layers.

The React admin frontend is in [`hotel-admin`](../hotel-admin).

## Features

- Email/password and Google sign-in, profile management, and password reset.
- Access and rotating refresh JWTs in HttpOnly cookies, with CSRF protection for cookie-authenticated write requests.
- Role-protected room, room type, booking, customer, and user administration.
- Availability checks, booking management, and full-payment processing.
- Image uploads to Cloudinary and email notifications through Nodemailer.
- Gemini chatbot with intent classification, semantic knowledge retrieval, and live room data.
- Gemini function tools for live availability, room types, booking drafts, and hotel policies.
- Authenticated AI booking drafts that hold available rooms for up to 15 minutes, recheck current prices at confirmation, and can be confirmed or cancelled.
- Rate limiting for authentication, password reset, and chatbot requests.

## Tech stack

| Area | Technologies |
| --- | --- |
| Runtime and API | Node.js, Express 5 |
| Database | MySQL, `mysql2` |
| Authentication | JWT, `bcryptjs`, Google Auth Library, cookie-parser |
| Chatbot | Google Gemini API (`@google/genai`) |
| Uploads and email | Cloudinary, Multer, Nodemailer |
| Tests | Node.js built-in test runner |

## Architecture

```text
server.js
├── routes/          HTTP route definitions
├── controllers/     Request handling
├── services/        Business logic and integrations
├── repositories/    Database access
├── middleware/      Authentication, roles, uploads, rate limits, CSRF
├── migrations/      Numbered SQL migrations
├── scripts/         Migration, demo seed, and knowledge ingestion
├── data/            Static hotel and chatbot knowledge
├── tests/           Automated tests
└── utils/           Shared helpers and authentication configuration
```

### Chatbot request flow

1. Classify the question intent.
2. Retrieve relevant knowledge chunks using Gemini embeddings and cosine similarity; query MySQL for live room information when relevant.
3. Generate an answer with Gemini and return it with its sources.

## Getting started

### Requirements

- Node.js 18 or later and npm
- MySQL 8.0 or a compatible MariaDB server
- A Google Gemini API key to use the chatbot and knowledge ingestion

Google OAuth, Cloudinary, and email credentials are only needed for their respective integrations.

### Install and configure

From this directory, install dependencies:

```bash
npm install
```

Copy `.env.example` to `.env` if you do not already have a local environment file (PowerShell):

```powershell
Copy-Item .env.example .env
```

Keep an existing `.env` and add or update values as needed. Set the database connection, `PORT_Server`, `FRONTEND_URL`, and a strong `JWT_SECRET`. Configure optional provider credentials to enable their integrations.

| Variable(s) | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection |
| `DB_CONNECTION_LIMIT` | MySQL connection pool size |
| `PORT_Server` | HTTP server port (for example, `5000`) |
| `FRONTEND_URL` | Allowed frontend origin for credentialed CORS and password-reset links |
| `JWT_SECRET` | Secret used to sign authentication tokens |
| `NODE_ENV` | Set to `production` for production cookie rules |
| `AUTH_COOKIE_SECURE`, `AUTH_COOKIE_SAME_SITE` | Cookie security settings; both must be explicitly configured in production |
| `GOOGLE_CLIENT_ID` | Google sign-in client ID |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL` | Gemini chat and embedding access |
| `CHATBOT_MAX_RETRIES`, `CHATBOT_TIMEOUT_MS` | Chatbot retry and timeout settings |
| `CLOUD_NAME`, `API_KEY`, `API_SECRET` | Cloudinary upload credentials |
| `EMAIL_USER`, `EMAIL_PASS` | Email sender credentials |
| `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD` | Local admin account created by the demo seed |

After login, the API sets HttpOnly access-token and refresh-token cookies and a CSRF token cookie. Cookie-authenticated write requests must echo the CSRF value in the `X-CSRF-Token` header. Access tokens expire after 15 minutes; refresh tokens expire after 5 days and rotate when used. In production, set `AUTH_COOKIE_SECURE=true` and explicitly set `AUTH_COOKIE_SAME_SITE`. Use HTTPS; `SameSite=None` is intended for cross-site frontend/API deployments and requires secure cookies.

> [!IMPORTANT]
> The migrations below initialize a new, empty application database. They do not upgrade an existing legacy schema. Back up existing data and plan a separate schema migration before applying them to a database that already contains application tables.

### Create a fresh database

Create the database in MySQL:

```sql
CREATE DATABASE hotel_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Set `DB_NAME=hotel_demo` in `.env`, then apply all numbered migrations in order:

```bash
npm run db:migrate
```

The migration script records applied filenames in `schema_migrations`, so subsequent runs skip completed migrations.

### Seed demo data (optional)

Set `DEMO_ADMIN_PASSWORD` in `.env` to a password of at least eight characters, then run:

```bash
npm run db:seed-demo
```

The seed creates or refreshes a demo admin, three room types, four rooms, a demo customer, and two future bookings with sample payments. For safety, it runs only when `DB_NAME` ends in `_demo`; do not use demo credentials or seed data in production.

Sign in to the admin portal with `DEMO_ADMIN_EMAIL` and `DEMO_ADMIN_PASSWORD`. Demo booking dates are relative to the day the seed runs.

### Set up chatbot knowledge (optional)

Set `GEMINI_API_KEY` and apply the migrations, then ingest the hotel's static knowledge:

```bash
npm run ingest
```

To force re-ingestion:

```bash
node scripts/ingest.js --force
```

### Run the API

```bash
# Development with automatic reload
npm run dev

# Production
npm start
```

The API listens at `http://localhost:<PORT_Server>` and is mounted under `/api`.

## API overview

All routes below are prefixed with `/api`. Protected routes require authentication; admin routes also require the administrator role.

| Area | Routes | Access |
| --- | --- | --- |
| Authentication | `POST /register`, `/login`, `/google-login`, `/refresh`, `/logout`, `/forgot-password`, `/reset-password`; `GET /profile`; `PUT /profile` | Public or authenticated, depending on route |
| Rooms | `GET /rooms`, `GET /rooms/:id`; `POST /rooms`, `PUT /rooms/:id`, `DELETE /rooms/:id` | Reads public; mutations admin |
| Room types | `GET /room-types`, `/room-types/search`, `/room-types/:id`; `POST /room-types`, `PUT /room-types/:id`, `DELETE /room-types/:id` | Reads public; mutations admin |
| Bookings | `GET /bookings/available-rooms`; `GET /bookings/dashboard/report`, `/bookings`; `GET /bookings/my-bookings`; `POST /bookings`; `PUT /bookings/:id/status`; `POST /bookings/:id/pay-full`; `DELETE /bookings/:id` | Availability public; booking actions authenticated; report, list, and delete admin |
| Customers and users | `/customers`, `/customers/:id`; `/users`, `/users/:id` | Admin |
| Chatbot | `GET /chatbot/knowledge`; `POST /chatbot`; `POST /chatbot/ingest`; `GET /chatbot/stats` | Knowledge and chat public (chat rate-limited); ingestion and stats admin |
| AI booking drafts | `POST /ai/booking-drafts`; `GET /ai/booking-drafts/:id`; `POST /ai/booking-drafts/:id/confirm`, `/cancel` | Authenticated; pending drafts temporarily hold their rooms and expire after 15 minutes |

## Available scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server with Nodemon |
| `npm start` | Start the API server |
| `npm test` | Run the configured test suite |
| `npm run test:chatbot` | Run selected chatbot unit tests |
| `npm run db:migrate` | Apply pending numbered SQL migrations |
| `npm run db:seed-demo` | Create or refresh local demo inventory and bookings |
| `npm run ingest` | Ingest chatbot knowledge |

## Project structure

```text
hotel-back/
├── controllers/
├── data/
├── middleware/
├── migrations/
├── repositories/
├── routes/
├── scripts/
├── services/
├── tests/
├── utils/
├── db.js
├── server.js
└── package.json
```
