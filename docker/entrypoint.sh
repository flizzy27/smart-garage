#!/bin/sh
set -e

# Say what is wrong: without this, wrong ownership only shows up as "disk I/O error".
# Really opens the file, because `-w` does not notice a read-only mount. Other
# errors, such as a full disk, do not keep the app from starting.
for path in /data /data/uploads /data/smart-garage.db /data/smart-garage.db-wal /data/smart-garage.db-shm; do
  [ -e "$path" ] || continue
  target="$path"
  [ ! -d "$path" ] || target="$path/.write-test"
  problem="$( (: >> "$target") 2>&1 )" || true
  [ ! -d "$path" ] || rm -f "$target" 2>/dev/null || true
  case "$problem" in
  *"Read-only file system"*)
    echo "[startup] ERROR: $path is mounted read-only."
    echo "[startup] Set the access mode of the AppData path to Read/Write in the Unraid template"
    echo "[startup] (with docker, remove ':ro' from the volume), then start again."
    exit 1
    ;;
  *"Permission denied"*)
    echo "[startup] ERROR: no write access to $path."
    echo "[startup] The app runs as UID $(id -u), GID $(id -g); $path belongs to $(stat -c '%u:%g, mode %a' "$path")."
    echo "[startup] Fix it in the Unraid terminal (or use your own data folder), then start again:"
    echo "[startup]   chown -R $(id -u):$(id -g) /mnt/user/appdata/smart-garage"
    echo "[startup]   chmod -R u+rwX /mnt/user/appdata/smart-garage"
    exit 1
    ;;
  esac
done

mkdir -p /data/uploads

if [ -f ./prisma.config.ts ]; then
  rm -f ./prisma.config.ts
fi

if [ -d ./prisma/migrations ]; then
  # Copies the database if this update changes it. A failure is logged, not fatal.
  node ./lib/backup/before-update.mjs ./prisma/migrations || true
  echo "[startup] Running database migrations…"
  prisma migrate deploy --schema=./prisma/schema.prisma
  echo "[startup] Migrations complete"
fi

if [ -f ./docker/ensure-catalog.mjs ]; then
  echo "[startup] Checking vehicle catalog…"
  # An existing install only needs a top-up, and that import is upsert-only —
  # run it alongside the app instead of holding the container hostage for
  # minutes after a Force Update. A fresh install still waits, because an
  # empty catalog would leave the "add vehicle" form with nothing to pick.
  CATALOG_PLAN="$(node ./docker/ensure-catalog.mjs --plan 2>/dev/null | tail -n 1 || echo blocking)"
  case "$CATALOG_PLAN" in
    skip)
      echo "[startup] Vehicle catalog is up to date"
      ;;
    background)
      echo "[startup] Vehicle catalog update runs in the background — the app is available now"
      node ./docker/ensure-catalog.mjs &
      ;;
    *)
      node ./docker/ensure-catalog.mjs
      ;;
  esac
fi

echo "[startup] Starting Smart Garage…"
exec node server.js
