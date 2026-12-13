# Running the AEOps live demo

This guide explains what is running in this folder, why it is isolated, and how to present the
real database-plugin workflow.

## What this demo runs

Docker Compose starts three services:

| Service | Purpose |
| --- | --- |
| `frontend` | The AEOps React UI, served at `http://localhost:5174`. Its `/api` requests are proxied to the API container. |
| `api` | The actual AEOps FastAPI application, session engine, production keyword router, plugin lifecycle, database adapter, and approval gates. |
| `db` | A disposable PostgreSQL 16 database with a seeded `public.orders` table and 30,000 demo rows. |

This is a live integration demo, not the simulated `#/demo` walkthrough. It requires no AWS
account, GitHub token, or external LLM. The fake LLM is used, while the actual database plugin
connects to PostgreSQL, inspects the query plan, proposes a real index, and waits for approval.

Only the frontend is published to the host, bound to `127.0.0.1:5174`. The API and database have
no published host ports and communicate on the private Compose network. Do not expose this
development stack to a network or point it at production resources.

## First-time setup

Requirements: Docker Desktop with Docker Compose, and internet access to download the container
images and npm packages on first startup.

Open PowerShell and run:

```powershell
Set-Location "C:\Users\Asus\Desktop\REACT-TEST\AEOPS_1\test-rrepo"
Copy-Item .env.example .env
docker compose up --build
```

Wait until the frontend has finished installing packages and all services are running. Open
<http://localhost:5174>.

The local demo login defaults to:

- Username: `admin`
- Password: `demo-admin-change-this`

These are development-only credentials. Change `ADMIN_PASSWORD`, `JWT_SECRET`, and
`POSTGRES_PASSWORD` in `.env` before sharing the machine or the demo. Do not put real credentials
in this directory or commit `.env`.

To leave the services running in the background, start them with `docker compose up --build -d`.
Check readiness with:

```powershell
docker compose ps
Invoke-RestMethod http://localhost:5174/api/health
```

The API health response should report `"status": "ok"` and `"db": "ok"`. The database seeded by
this demo is a separate PostgreSQL service; the API's own session and audit data is stored in its
own SQLite file/volume.

## Activate the database plugin

The plugin is intentionally not active on first boot. Sign in as the admin and open **Plugins**:

1. Install the `database` plugin.
2. Save this `DB_DSN` credential:

   ```text
   postgresql://aeops_demo:aeops-demo-only@db:5432/aeops_demo
   ```

   Use hostname `db`, which resolves inside Docker. `localhost` from the API container would not
   refer to PostgreSQL.
3. Grant `read:database` and `write:index.create`. Leave `write:backend.cancel` ungranted; this
   demo does not need permission to cancel database sessions.
4. Run the plugin's validation. It performs a read-only connection check.
5. Activate the plugin.

The Compose stack uses the development `env` secret provider, which keeps the entered credential
in the running API process. If the API container is recreated, enter `DB_DSN` again and repeat
validation/activation if needed.

## Present the real issue-to-plugin flow

1. In **New session**, expand **Options**.
2. Enter this single read-only SELECT in **Database SELECT query**:

   ```sql
   SELECT * FROM public.orders WHERE customer_id = 42
   ```
3. In the issue description, enter:

   ```text
   The PostgreSQL database query is slow; please fix it.
   ```
4. Submit the session. The actual backend keyword router selects the database plugin. The plugin
   uses a read-only database session to inspect the query plan.
5. Review the diagnosis and approval card. For the seeded data, the expected proposal is similar
   to:

   ```sql
   CREATE INDEX CONCURRENTLY idx_aeops_orders_customer_id
   ON orders (customer_id);
   ```
6. Point out that the approval is still pending and no index exists yet. Approve only if the
   proposal targets the disposable `orders` table and matches what you intend to demonstrate.
7. After approval, AEOps rechecks the proposal and system fingerprint, executes the index creation,
   and verifies the query plan. The decision and outcome can be reviewed in **History**.

Rejecting the proposal leaves the database unchanged. Approval performs a real DDL operation on
the local demo database. It does not update production or any external database.

## Repeat or reset the demo

The same session can remain in app history, and an approved index remains in the PostgreSQL
volume. To start over with a clean PostgreSQL seed, remove this Compose project's volumes:

```powershell
docker compose down -v
docker compose up --build
```

**This deletes the demo's PostgreSQL data, AEOps sessions/audit data, and frontend dependency
volume for this Compose project.** Do not run it if you want to keep those records. It does not
delete volumes belonging to other Compose projects.

To stop the stack but retain its data, use:

```powershell
docker compose down
```

## Troubleshooting

- **A service is not ready:** `docker compose ps` shows its state. Inspect logs with
  `docker compose logs --tail 100 api db frontend`.
- **Login fails:** check the `ADMIN_USERNAME` and `ADMIN_PASSWORD` values in `.env`. The admin
  user is created on first database initialization; resetting the Compose volumes recreates it.
- **Database plugin validation fails:** confirm the DSN hostname is `db`, the username/password
  match the seed, and the PostgreSQL service is healthy.
- **No approval appears:** confirm the database plugin is active, the description contains
  database/PostgreSQL/query terminology, and a single SELECT query was supplied.
- **The proposal is unexpected:** do not approve it. Inspect the diagnosis and target; reset the
  disposable database only if you want a fresh seed.
- **Port 5174 is already occupied:** change only the host side of the frontend port mapping in
  `docker-compose.yml`, then open the new host port. Keep the host binding on `127.0.0.1`.

## Scope and limitations

- PostgreSQL execution and the API's routing, plugin selection, approval, and verification path
  are real in this setup.
- The database is local, seeded, and disposable. The data and expected query plan are for a demo,
  not a production performance benchmark.
- Plugin selection here uses the actual keyword router; this does not demonstrate model-based
  classification. The LLM is offline/fake.
- AWS is not configured. GitHub is not part of this live demo; running repository tests requires
  the configured sandbox and a test repository.
- `http://localhost:5174/#/demo` remains the separate simulated UI walkthrough. Use **New
  session** to demonstrate the real backend flow.
