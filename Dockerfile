# syntax=docker/dockerfile:1.7

FROM python:3.14-slim AS tooling
COPY --from=ghcr.io/astral-sh/uv:0.13.5 /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never
WORKDIR /build

# Export only third-party requirements. Workspace version bumps leave this file
# unchanged, allowing the large dependency layer to survive application releases.
FROM tooling AS requirements
COPY pyproject.toml uv.lock ./
COPY packages/inquiro/pyproject.toml packages/inquiro/pyproject.toml
COPY packages/excerpo/pyproject.toml packages/excerpo/pyproject.toml
RUN uv export --frozen --no-dev --no-emit-workspace --extra postgres --extra citation \
    --no-header --no-annotate --output-file /requirements.txt

FROM tooling AS dependencies
COPY --from=requirements /requirements.txt /requirements.txt
RUN --mount=type=cache,target=/root/.cache/uv \
    uv venv /opt/venv \
    && uv pip sync --python /opt/venv/bin/python --require-hashes /requirements.txt

# Install the three small workspace wheels separately from third-party packages.
# No frontend files, tests or docs enter this stage's build inputs.
FROM dependencies AS application
ENV QUIREBASE_BUILD_FRONTEND=false
COPY pyproject.toml uv.lock README.md LICENSE THIRD_PARTY.md ./
COPY scripts/hatch_build.py scripts/hatch_build.py
COPY migrations migrations
COPY src src
COPY packages/inquiro/pyproject.toml packages/inquiro/README.md packages/inquiro/LICENSE packages/inquiro/
COPY packages/inquiro/src packages/inquiro/src
COPY packages/excerpo/pyproject.toml packages/excerpo/README.md packages/excerpo/LICENSE packages/excerpo/
COPY packages/excerpo/src packages/excerpo/src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv build --all-packages --no-sources --wheel --out-dir /wheels \
    && uv pip install --python /opt/venv/bin/python --no-deps --no-index \
        --target /opt/application /wheels/*.whl

FROM python:3.14-slim AS backend
ENV PATH="/opt/application/bin:/opt/venv/bin:$PATH" \
    PYTHONPATH=/opt/application \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    QUIREBASE_DATA_DIR=/data \
    QUIREBASE_DATABASE_URL=sqlite:////data/quirebase.db \
    QUIREBASE_SERVE_FRONTEND=false

# Keep OS tools in their own stable layer, matching the bundled PostgreSQL server.
RUN set -eux; \
    apt-get update; \
    install -d /usr/share/postgresql-common/pgdg; \
    python -c "import urllib.request; urllib.request.urlretrieve('https://www.postgresql.org/media/keys/ACCC4CF8.asc', '/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc')"; \
    . /etc/os-release; \
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends postgresql-client-18; \
    rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 10001 quirebase \
    && useradd --system --uid 10001 --gid quirebase --home-dir /data --shell /usr/sbin/nologin quirebase \
    && install -d -o quirebase -g quirebase /data
COPY --from=dependencies /opt/venv /opt/venv
COPY --from=application /opt/application /opt/application
USER 10001:10001
WORKDIR /data
VOLUME ["/data"]
EXPOSE 9060
STOPSIGNAL SIGTERM
CMD ["quirebase", "serve", "--host", "0.0.0.0", "--port", "9060"]

FROM oven/bun:1.4.4 AS assets
WORKDIR /build/frontend
COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile
COPY frontend ./
RUN bun run build \
    && bun run scripts/export-csp.ts build/index.html /build/csp.caddy

# Static UI and same-origin reverse proxy; TLS terminates at the site's outer proxy.
FROM caddy:2.11.7-alpine AS frontend
ENV QUIREBASE_API_UPSTREAM=web:9060
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=assets /build/csp.caddy /etc/caddy/csp.caddy
COPY --from=assets /build/frontend/build /srv
EXPOSE 8080
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]

# A plain `docker build .` continues to produce the Python runtime.
FROM backend AS runtime
