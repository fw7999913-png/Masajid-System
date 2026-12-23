#!/bin/sh
# Lightweight container entrypoint for Masajid-System (Railway Volume & VPS compatible).
# Railway mounts persistent volumes as root:root (UID 0). When started as root, this script
# ensures the attachment and backup directories exist and are owned by the unprivileged
# masajid user (UID 1001), then immediately drops privileges via setpriv before exec'ing Node.
set -eu

UPLOAD_PATH="${UPLOADS_DIR:-${STORAGE_DIR:-/data/attachments}}"
BACKUP_PATH="${BACKUP_DIR:-/data/backups}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$UPLOAD_PATH" "$BACKUP_PATH"
  chown -R masajid:masajid "$UPLOAD_PATH" "$BACKUP_PATH"
  export HOME=/app
  exec setpriv --reuid=1001 --regid=1001 --init-groups -- "$@"
fi

mkdir -p "$UPLOAD_PATH" "$BACKUP_PATH" 2>/dev/null || true
exec "$@"
