# Solera Hotel

Website and hotel management system built with Node.js, Express, and MySQL. The original SQLite database remains available as the migration source and is not modified or deleted.

## Local setup

Requirements: Node.js 20 or newer and MySQL 8 or compatible.

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env` and set the local MySQL connection values. Do not commit `.env`.
3. In phpMyAdmin, select the existing `solera_hotel` database and import [`database/schema.sql`](./database/schema.sql). If the database does not exist, create it first.
4. Run `npm run db:migrate:sqlite` to copy data from `solera.db`, or pass another SQLite file path to `node scripts/migrate-sqlite-to-mysql.js`.
5. Start the server with `npm start` and open http://localhost:3000.

The existing MySQL database already has tables and records with names such as `users` and `rooms`. To avoid changing or overwriting them, this application stores its data in `app_users`, `app_rooms`, `app_guests`, `app_bookings`, and `app_payments`. Existing tables are left untouched. The migration script refuses to import if any of the `app_*` tables already contain data, and verifies all imported columns and row counts. It preserves SQLite IDs, password hashes, timestamps, payments, and relationships.

The root `schema.sql` is the legacy SQLite schema; do not import it through phpMyAdmin. The MySQL schema is `database/schema.sql`. The original `solera.db` remains the migration source. A verified pre-migration backup is stored outside this repository at `C:\laragon\backup\solera-hotel\solera-sqlite-pre-mysql-20261218.db`.

## MySQL environment

| Variable | Example |
|---|---|
| `DB_HOST` | `127.0.0.1` |
| `DB_PORT` | `3306` |
| `DB_USER` | `root` |
| `DB_PASSWORD` | Set your local MySQL password; blank only when the local account has no password |
| `DB_NAME` | `solera_hotel` |
| `SESSION_SECRET` | Random value of at least 32 characters in production |

`npm start` creates missing `app_*` tables. On a new development database it creates demo data; in production it only creates the initial administrator and rooms when the application tables are empty, and requires `ADMIN_USERNAME` and `ADMIN_PASSWORD` (minimum 12 characters). It never seeds over existing application records.

## Roles and features

- Admin: users, rooms, reservations, payments, dashboard, and reports.
- Resepsionis: reservations, check-in/out, guests, payments, and room status.
- Manager: dashboard and reports only.
- Payments are transaction records; the application does not process card payments.

## Migration and deployment status

Do not deploy until the MySQL import and feature tests have passed. This project has not been deployed as part of the MySQL migration. Deployment must use a MySQL service and credentials that are configured outside the source repository; never upload `.env`, the SQLite database, or the backup.
