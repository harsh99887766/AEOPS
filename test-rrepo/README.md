# AEOps local live demo

This folder runs the actual AEOps API, frontend, router, database plugin, and approval workflow
against a disposable PostgreSQL container. AWS is not required. The demo database is seeded with
30,000 test rows; the sample query should produce a sequential scan and a real index proposal.
See [DEMO-GUIDE.md](./DEMO-GUIDE.md) for what is running, the reason for the isolated setup, and
the full operator walkthrough.

Only the frontend is published, on `127.0.0.1:5174`. The API and PostgreSQL are reachable only
inside the Compose network. Do not publish them or use production credentials/resources.
`APP_ENV=dev` and the local secret provider are for this isolated demo only. The backend runs in a
container, so enter the PostgreSQL DSN shown below (host `db`) in the Plugins page, not `localhost`.

## Start

From this directory:

```powershell
Copy-Item .env.example .env
docker compose up --build
```

Wait for the frontend container to finish `npm ci`, then open <http://localhost:5174>.
Sign in with `admin` / `demo-admin-change-this` unless you changed them in `.env`.

## Activate the database plugin

As the admin, open **Plugins** and configure the database plugin in order:

1. Install the plugin.
2. Save its required `DB_DSN` credential as
   `postgresql://aeops_demo:aeops-demo-only@db:5432/aeops_demo`.
3. Grant `read:database` and `write:index.create`. Leave `write:backend.cancel` ungranted.
4. Run its read-only validation and activate it.

The `env` provider stores credentials in the running API process memory in this development
configuration; re-enter `DB_DSN` after recreating the API container.

## Run the real plugin flow

1. Open **New session** and expand **Options**.
2. Put this single read-only query in **Database SELECT query**:

   ```sql
   SELECT * FROM public.orders WHERE customer_id = 42
   ```

3. Describe the issue: `The PostgreSQL database query is slow; please fix it.`
4. Follow the session events. The real database plugin should diagnose the sequential scan and
   request approval for its proposed index. Confirm the table and command on the approval card.
5. Approve only if the proposal matches the disposable `orders` table. The backend then rechecks
   state, creates the index, and verifies the query plan.

The database plugin applies the actual approved DDL to this disposable database. Rejecting the
proposal makes no change. To replay from a clean seed, stop the demo and remove only its named
database volume:

```powershell
docker compose down
docker volume ls --filter "name=postgres-data"
```

After confirming the Compose-generated volume name belongs to this project, remove that exact
volume with `docker volume rm <volume-name>`, then run `docker compose up --build` again. Do not
use `docker compose down -v` if you want to preserve the AEOps session and app data volumes.

## Stop

```powershell
docker compose down
```

This stops the containers and keeps their volumes. `docker compose down -v` also erases this
demo's seeded database and application data.

## Limits

- The API/router/plugin execution and PostgreSQL DDL are real; the database is intentionally local
  and disposable.
- `#/demo` remains a separate UI simulation. Use **New session** for this live backend flow.
- The fake LLM is offline. Database routing is by the production keyword router; this does not
  demonstrate model-based classification.
- AWS is not configured. The GitHub adapter runs repository tests in a sandbox; confirm that the
  sandbox is available before attempting a live GitHub-plugin demo. Never set
  `PYTEST_SANDBOX=none` for an untrusted repository.
- AEOps application data and plugin credentials are development-only. Do not expose this stack to a
  network or use production credentials.
