# Gym Management Website

A mobile-friendly gym portal with separate member and owner experiences. Built with Node.js, Express, SQLite, server-side sessions and a responsive vanilla-JS frontend.

## Features

### Members
- Sign up using an email address or mobile number; sign in using either.
- Member dashboard with membership, fee dues, payments and visit totals.
- Profile editing, payment history, attendance history and achievements.
- Personal QR code display for front-desk check-in.

### Owner
- One private owner account is provisioned from environment variables on first startup.
- No public owner signup route or role selection.
- Dashboard for client totals, attendance, collections and outstanding dues.
- Client directory, membership assignment, payment entry, manual/QR-marked attendance, plans, achievements and CSV reports.

## Requirements

- Node.js 20 or newer
- npm

## Run locally

1. Extract the project folder.
2. Open a terminal in the `Gym Management Website` folder.
3. Install dependencies:

   ```bash
   npm install
   ```

4. Copy `.env.example` to `.env`.
5. Edit `.env` and set a long random `SESSION_SECRET`, plus your private owner email and a strong owner password.

   ```env
   PORT=3000
   SESSION_SECRET=use-a-long-random-secret-here
   OWNER_EMAIL=owner@example.com
   OWNER_PASSWORD=use-a-strong-password
   GYM_NAME=IRON HOUSE FITNESS
   ```

6. Start the server:

   ```bash
   npm start
   ```

7. Open **http://localhost:3000** in your browser.

The SQLite database and session store are created automatically in `data/`.

## Owner login

Use the `OWNER_EMAIL` and `OWNER_PASSWORD` values from your `.env` file on the regular login screen. The default values in `.env.example` are for local development only. Change them before first use. The owner is created on first database initialization; if you already started the app with different credentials, change the owner password in the database or remove `data/gym.sqlite` only if you are comfortable resetting all local gym data.

## QR attendance note

Members can display a personal QR code. In this starter version, the owner verifies the member and records the check-in with the QR method from the Attendance tab. A camera-based QR scanner is not included yet. Facial recognition is intentionally not implemented.

## Security notes

- Passwords are hashed with bcrypt.
- Owner role cannot be selected during public signup.
- Owner endpoints require an authenticated owner session.
- Sessions are stored in SQLite and use HTTP-only, same-site cookies.
- Helmet security headers and API rate limiting are enabled.
- Set `SESSION_SECRET` to a unique random value. Use HTTPS and secure deployment settings before exposing the app publicly.
- This is a local starter app, not a payment processor. Payment entries are records entered by the owner; no card or UPI payment is collected.

## Project structure

```text
Gym Management Website/
├── data/                 # SQLite database and session store (created at runtime)
├── public/
│   ├── app.js            # Frontend views and API calls
│   ├── index.html        # App entry point
│   └── styles.css        # Responsive styling
├── .env.example
├── .gitignore
├── package.json
├── README.md
└── server.js             # Express API, authentication and SQLite schema
```
