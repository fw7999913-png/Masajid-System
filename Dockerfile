# Multi-stage production Dockerfile for Masajid-System (Al-Imarah Association)
# Runs as a dedicated non-root user, bundles local IBM Plex Sans Arabic fonts,
# association logo, and Chromium for offline A4 PDF & field-photo watermarking.

# ---------- Stage 1: Build Frontend & Install Dependencies ----------
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig*.json vite.config.ts index.html ./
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

# ---------- Stage 2: Production Runtime (Non-Root) ----------
FROM node:24-slim AS runtime
WORKDIR /app

# Install Chromium (for offline PDF & watermark rendering) and postgresql-client (for backup/restore)
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium ca-certificates postgresql-client \
 && rm -rf /var/lib/apt/lists/*

# Create non-root runtime user and persistent data directories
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

USER masajid
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "scripts/local/start-prod.mjs"]
