# Deployment and operations

## Supported platforms

Python 3.12+ wheels are the common installation path on Windows, macOS and Linux. Install with `uv tool install` or in a virtual environment, then run `quirebase init-db`, `quirebase create-admin`, `quirebase serve`, and a separate `quirebase worker` process. EmbedPDF/PDFium and UI assets are already included in release wheels.

Quirebase, `inquiro` and `excerpo` are versioned together and published to the same Python package
index. A release publishes the two standalone workspace packages before the matching Quirebase
artifact; Quirebase pins both dependencies to its own version so a standard wheel installation
cannot silently combine incompatible workspace releases. Build all three together with
`uv build --all-packages --no-sources` after building the frontend, and verify the full wheel set in
an isolated environment before distribution.

SQLite is intended for a single-host installation with one worker. The application uses SQLAlchemy's
`asyncio` and `aiosqlite` optional groups and derives `sqlite+aiosqlite` from the familiar
`sqlite:///...` setting. PostgreSQL is recommended for teams and supports concurrent workers
through `FOR UPDATE SKIP LOCKED`; the `postgres` extra installs SQLAlchemy's
`postgresql-psycopgbinary` group. `QUIREBASE_DATABASE_URL` takes a
libpq URL
(`postgresql://...` or the `postgres://` alias) that the application opens with psycopg's native
async implementation and passes to `pg_dump` and `pg_restore` unchanged. SQLAlchemy driver
spellings such as `postgresql+psycopg://`, `postgresql+psycopg2://` and `postgresql+asyncpg://`
are rejected as configuration errors, so one URL serves the application, durable workflows and
maintenance tooling.
Set `QUIREBASE_DATABASE_URL`, `QUIREBASE_DATA_DIR`,
`QUIREBASE_ALLOWED_HOSTS`, and secure cookies behind HTTPS. Native MCP clients send no `Origin`;
explicitly set `QUIREBASE_MCP_ALLOWED_ORIGINS` to a comma-separated list of trusted origins before
enabling browser-based MCP clients. Quirebase then handles CORS preflights for the MCP methods and
headers and exposes `MCP-Session-Id`; a `:*` suffix permits any numeric port for a named development
origin such as `http://localhost:*`.

The JSON HTTP API is served under `/api/v1/`, with OpenAPI at `/openapi.json` and interactive
`/docs`. Programmatic clients use `Authorization: Bearer` with the same expiring API Tokens as MCP.
The browser application uses Login Session cookies, with Origin checks on unsafe requests.
An explicit Authorization header selects Bearer authentication. `QUIREBASE_MCP_ALLOWED_ORIGINS`
configures MCP CORS only; it does not enable cross-origin browser access to `/api/v1/`.

For identifier lookup and Discovery (online scholarly search), set a monitored `INQUIRO_CONTACT_EMAIL`; NCBI and OpenAlex API keys are optional. See `METADATA_LOOKUP.md`. Restrictive egress firewalls should allow only the documented Provider hosts.

Tag Recommendations use offline YAKE by default. To use the optional semantic engine, install
`quirebase[keybert]`, set `QUIREBASE_RECOMMENDATION_ENGINE=keybert`, and point
`QUIREBASE_KEYBERT_MODEL_PATH` at an administrator-provisioned local Model2Vec directory. Runtime
model downloads and remote model identifiers are not supported. Record the model's source and
license separately.

Use a reverse proxy for TLS and request-size limits. Set `QUIREBASE_EXTERNAL_ORIGIN` to the exact
public origin, including scheme and any non-default port, so Login Session mutations validate the
browser's `Origin` against the proxy-facing address rather than the container address. Do not expose
Uvicorn directly to the public internet. The bundled Compose deployment publishes its frontend gateway on
loopback (`QUIREBASE_BIND_ADDRESS`, default `127.0.0.1`); set a host IP or `0.0.0.0` only when the
reverse proxy cannot reach loopback. Preserve the application data directory independently from the
installed wheel.

## Container images and layer reuse

Compose runs `frontend` (static UI and same-origin gateway), `web` (API/MCP), `worker`, `migrate`
and PostgreSQL. Only `frontend` publishes `QUIREBASE_PORT` on the configured loopback address;
point the outer TLS proxy at that same address and port. The API port is private. The gateway
forwards API, MCP, documentation and health paths unchanged and serves the static SPA separately.
It receives no database credentials or object-store volume. The loopback-only gateway trusts
private proxy hops by default to preserve the outer HTTPS scheme and original client IP chain.
Set `QUIREBASE_TRUSTED_PROXIES` to the outer proxy's exact IPs/CIDRs as seen from the frontend
container when the gateway is reachable by other private clients, or when the proxy has public
source addresses. This setting is separate from the API/MCP browser Origin rules.

The published images are `ghcr.io/jadeiin/quirebase:<tag>` for API/worker/migrations and
`ghcr.io/jadeiin/quirebase-frontend:<tag>` for static delivery. `QUIREBASE_IMAGE_TAG` selects
the same release for both. To build the checkout and start it locally:

```sh
make docker-env
make docker-build
make docker-up
make docker-admin
```

For published releases, set an explicit release tag in `.env.docker`, then use `make docker-pull`
and follow the upgrade procedure below before starting it. The external proxy target and data
volumes are unchanged from the prior Compose layout, but the public port now belongs to
`frontend`; remove old service-specific port overrides that expose `web` directly.

The backend image separates OS tools, `/opt/venv` third-party dependencies and `/opt/application`
workspace wheels. The dependency requirements export includes hashes and excludes workspace
packages and annotations, so a workspace version bump alone need not replace the large dependency
layer. UI-only changes do not enter the backend build; Python-only changes replace its final
application layer. Docker downloads only missing content layers on a host that retains its image
cache. Updating Python, OS tools or actual dependencies still requires their changed layers;
there is no claim that every release downloads zero dependencies. Build caches and retained
images must be kept for reuse, and an initial switch to this layout requires its new layers once.

Build individual images with `docker build --target backend -t quirebase:local .` and
`docker build --target frontend -t quirebase-frontend:local .`. Docker CI builds both targets,
checks the real gateway, and runs `python3 scripts/check-image-layers.py quirebase:smoke` against
the smoke backend to verify that UI changes preserve its image ID and Python changes preserve
every layer except the final application layer. Image publication has separate backend/frontend
build-cache scopes.

For a custom static host, keep the frontend and API under one public origin using a reverse
proxy and set `QUIREBASE_SERVE_FRONTEND=false` on the Python process. Build a backend wheel with
`QUIREBASE_BUILD_FRONTEND=false uv build --wheel`; the standard wheel build still bundles the UI.
The static host must supply matching CSP and cache behavior, serve missing assets as 404, and
preserve API/MCP/documentation routing. `docker/Caddyfile` and the build-time
`frontend/scripts/export-csp.ts` implement these policies for the supplied gateway. Keep matching
frontend/backend release versions; a static-only deployment change does not prove API compatibility.

## Workers and recovery

One worker is the default deployment. Its executor ID (`quirebase-worker` unless
`QUIREBASE_WORKFLOW_EXECUTOR_ID` overrides it) is stable, so a restarted or recreated worker
recovers the workflows it had in flight when DBOS launches. The Compose worker keeps a fixed
container name, so `--scale worker=N` is refused instead of silently running replicas under one
identity; to run several workers, add one worker service per replica in a Compose override and
set a distinct `QUIREBASE_WORKFLOW_EXECUTOR_ID` for each. A workflow whose executor ID is gone
for good is listed and resumed manually with `quirebase recover-workflows <executor-id> --apply`.

## Retained data

Hourly worker maintenance prunes expired sessions/throttle windows and terminal metadata in bounded
transactions. These positive deployment settings control the remaining windows:

| Environment variable | Default |
| --- | --- |
| `QUIREBASE_ANNOTATION_UNDO_HOURS` | 24 |
| `QUIREBASE_WORKFLOW_HISTORY_RETENTION_DAYS` | 7 |
| `QUIREBASE_TERMINAL_METADATA_RETENTION_DAYS` | 30 |
| `QUIREBASE_AUDIT_RETENTION_DAYS` | 90 |
| `QUIREBASE_IMPORT_BATCH_RETENTION_DAYS` | 7 |

Terminal metadata includes accepted/revoked/expired Invitations and Workspace Invitations,
revoked/expired API Tokens and terminated membership generations. Workflow retention begins at
completion and preserves dependencies of retained parents. After retirement the workflow ID cannot
be resumed or reused. The administrator Maintenance page shows latest cleanup timestamps/counts,
workflow/checkpoint row counts, database allocation and reusable SQLite space. Integrity diagnostics
retain only the latest scan with exact error counts and up to 100 samples.

Import history is a secondary paginated page. Import Batches expire after their last state change;
reads do not extend retention, and active or unconfirmed durable preparations remain protected.
Editors may delete records early. Expiring or deleting a committed receipt keeps its Items and files
but ends confirmation replay and the corresponding Library filter; expiring staging also releases
its temporary files through durable cleanup. Complete ItemRead history remains.
Moderator Annotation deletion is immediate; ordinary Annotation/Reply deletion allows Undo only
inside its configured window. No content, account or backup expiry policy is introduced.

## Object storage

`QUIREBASE_OBJECT_STORE=local` keeps immutable objects below
`QUIREBASE_DATA_DIR/objects`. For S3 or an S3-compatible service, set
`QUIREBASE_OBJECT_STORE=s3`, `QUIREBASE_S3_BUCKET`, and optionally
`QUIREBASE_S3_REGION`, `QUIREBASE_S3_ENDPOINT`, and `QUIREBASE_S3_PREFIX`. An HTTP
endpoint is accepted for private MinIO or Garage deployments; use TLS for traffic
crossing a trusted host boundary. `docker-compose.s3.yml` bundles a single-node Garage
service for the Compose deployment (`make docker-up-s3`); Garage bootstraps its access
key and bucket on first start, and the CI storage suite runs against the same image.
That bundled variant serves S3 region `us-east-1` as fixed by `docker/garage.toml`,
because Garage only reads its region from that file; configure a different region with an
external S3 service through the base compose file and `QUIREBASE_S3_REGION` instead. The
bundled Garage is one node with `replication_factor = 1` and no bucket versioning, and
`quirebase backup` refuses non-local object storage, so its volume holds the only copy of
every object. Treat `make docker-up-s3` as a single-host convenience deployment, keep an
independent snapshot or bucket mirror off the host, and stop the `garage` service while
snapshotting its volume:

    docker compose -f docker-compose.yml -f docker-compose.s3.yml --env-file .env.docker stop garage
    docker run --rm -v quirebase_garage-data:/source:ro -v "$PWD":/backup alpine \
        tar czf /backup/garage-data-$(date +%F).tgz -C /source .
    docker compose -f docker-compose.yml -f docker-compose.s3.yml --env-file .env.docker start garage

Restore by stopping the stack, extracting the archive into the `quirebase_garage-data`
volume, and starting it again. Production deployments should use an external S3 service
with versioning, replication or an independent backup policy.

Quirebase uses obstore's native S3 authentication. Supply `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY` and optional `AWS_SESSION_TOKEN` to the web and worker
processes. Other authentication methods follow obstore's native AWS configuration.

For direct PDF and Annotation Export downloads, set `QUIREBASE_SIGNED_DOWNLOADS=true`.
The content API reauthorizes each request and responds with a non-cacheable 307 to a native
S3 signed GET URL. `QUIREBASE_SIGNED_DOWNLOAD_SECONDS` defaults to 60 and accepts 1–300 seconds;
export URLs also end before the artifact expires. An issued URL remains usable until its expiry
if membership is revoked in the meantime. Local storage continues streaming through Quirebase.

Direct delivery requires an S3 endpoint reachable by both the application and the browser.
Container-only hostnames such as the bundled `http://garage:3900` cannot serve browser downloads;
keep streaming enabled for that deployment, or configure a public TLS endpoint. The S3 bucket's
CORS must allow the exact Quirebase application origin, GET/HEAD, Range and conditional request
headers, and expose `Content-Disposition`, `ETag`, `Content-Length`, `Content-Range` and
`Accept-Ranges`. Browser download requests use same-origin application credentials and the S3 URL's
signature. Configure CORS on the object service separately; MCP's origin allowlist does not configure
it. The application CSP already permits HTTP(S) connections used by its reader. Annotation Export
objects carry attachment disposition and the filename `annotated.pdf` at upload time.

Before switching an existing installation, copy every physical object below the
local object directory to the configured bucket/prefix while preserving its key.
The current release does not perform that external data migration automatically.
Web and every worker must use the same backend, bucket, and prefix.

## Backups

Stop every web and worker process before creating or restoring a backup. The database and object
files are copied separately; running writes or cleanup could make the archive incomplete.
`quirebase backup backup.zip` creates a SQLite snapshot or invokes `pg_dump` for PostgreSQL, adds
immutable objects, and writes a database checksum manifest. Store the archive outside the data
directory and any volumes you may recreate. This path requires local object storage; protect S3
with its own versioning and backup policy, and snapshot or mirror the bundled Garage volume as
described under Object storage. `quirebase verify-backup backup.zip` verifies the database checksum
and archive paths, not individual object checksums. Test restoration periodically on a separate
installation. `quirebase restore backup.zip --force` replaces the configured database and overlays
backed-up objects.

Deleting retained records makes database pages reusable; it does not necessarily shrink files.
For SQLite, stop every web and worker process, then run `quirebase compact-sqlite` against the same
`QUIREBASE_DATABASE_URL`. It requires an existing SQLite file, obtains an exclusive lock, checkpoints
the WAL and runs `VACUUM`; it fails on lock contention and never runs automatically. Leave free disk
space for SQLite's temporary rebuild. For PostgreSQL, ordinary autovacuum reuses deleted space;
returning it to the filesystem requires a separately scheduled database-maintenance operation.

`quirebase doctor` checks database connectivity, initialized tables, durable workflow storage,
writable directories, PyMuPDF, the configured Recommendation Engine, object existence and sizes,
and Workspace/Project integrity. It does not hash stored objects. `quirebase reindex` rebuilds the
Library Search index. The administrator page can retry failed jobs and rebuild all Item Tag Recommendations after an engine
or model change; `/metrics` exposes authenticated job and content counts. The worker installs an
hourly DBOS Schedule for export cleanup, Object Store integrity scanning and orphan reconciliation;
the schedule is persisted and does not depend on a process-local timer loop. File Revision work is
partitioned by revision with bounded worker/global concurrency, object cleanup uses its own
non-partitioned queue, and Recommendation inference is isolated from Library Search projection.

## Building assets from source

`frontend/build` is generated and not tracked by git. From a source checkout, run
`bun install --cwd frontend` and `bun run --cwd frontend build`; FastAPI serves that directory
directly. Hatch includes the same directory as frontend data when building the release wheel,
without copying generated assets into the Python source tree. EmbedPDF's PDFium WebAssembly binary
remains a content-hashed, same-origin Vite asset.

## Upgrades

Stop web and workers and keep a backup outside the installation's volumes before updating.
Install matching Quirebase, Inquiro and Excerpo versions. Follow the target release's database
instructions; an alpha release may require recreating the database and reimporting content.
`quirebase init-db` applies the installed migration chain and initializes workflow storage.
Run `quirebase doctor` before restarting web and workers. Source checkouts also require a new
frontend build as described above when using bundled delivery. For Compose, stop `frontend` as
well during a coordinated application upgrade, pull both matching image tags, run the one-shot
`migrate` service and `quirebase doctor`, then start the stack. Replacing frontend resources does
not require a database migration when API/worker code and schema are unchanged. Long-open tabs
can still reference old hashed chunks; use a controlled reload for coordinated alpha upgrades,
and retain prior static resources at a custom host when uninterrupted old tabs are required.
