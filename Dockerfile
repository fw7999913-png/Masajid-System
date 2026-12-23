# Multi-stage production Dockerfile for Masajid-System (Al-Imarah Association)
# Portable for Railway (with persistent Volume) and any Linux VPS / Docker host.
# Bundles local IBM Plex Sans Arabic fonts, PWA manifest/icons/sw.js, Chromium (A4 PDF & watermarks),
# and postgresql-client-17 (matching PostgreSQL 17 for pg_dump/pg_restore).

# ---------- Stage 1: Build Frontend & Install Dependencies ----------
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig*.json vite.config.ts index.html ./
COPY public ./public
COPY shared ./shared
COPY src ./src
COPY server ./server
COPY db ./db
COPY scripts ./scripts

RUN npm run build

# Prepare lean production node_modules + playwright-core for local Chromium PDF rendering
RUN mkdir -p /prod-deps \
 && cp package.json package-lock.json /prod-deps/ \
 && cd /prod-deps && npm ci --omit=dev \
 && cp -r /app/node_modules/playwright-core /prod-deps/node_modules/playwright-core

# ---------- Stage 2: Production Runtime ----------
FROM node:24-slim AS runtime
WORKDIR /app

# Install Chromium (offline PDF & photo watermarking) + PostgreSQL 17 client from official PGDG repo
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium ca-certificates curl gnupg \
 && install -d -m 0755 /usr/share/keyrings \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
      | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
 && . /etc/os-release \
 && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" \
      > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-17 \
 && apt-get purge -y --auto-remove gnupg \
 && rm -rf /var/lib/apt/lists/*

# Create unprivileged runtime user (UID/GID 1001) and default persistent data directories
RUN groupadd --system --gid 1001 masajid \
 && useradd --system --uid 1001 --gid masajid --home-dir /app --shell /usr/sbin/nologin masajid \
 && mkdir -p /data/attachments /data/backups \
 && chown -R masajid:masajid /app /data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV CHROMIUM_PATH=/usr/bin/chromium
ENV STORAGE_DIR=/data/attachments
ENV BACKUP_DIR=/data/backups

COPY --from=builder --chown=masajid:masajid /prod-deps/node_modules ./node_modules
COPY --from=builder --chown=masajid:masajid /app/package.json ./package.json
COPY --from=builder --chown=masajid:masajid /app/dist ./dist
COPY --from=builder --chown=masajid:masajid /app/shared ./shared
COPY --from=builder --chown=masajid:masajid /app/server ./server
COPY --from=builder --chown=masajid:masajid /app/db ./db
COPY --from=builder --chown=masajid:masajid /app/scripts ./scripts
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh

# Entrypoint fixes ownership on Railway root-mounted Volumes, then drops privileges to UID 1001 (masajid)
# before exec'ing Node.js so the application server never runs as root.
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "scripts/local/start-prod.mjs"]
