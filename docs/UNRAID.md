# Unraid

Install **Smart Garage** from the Community Applications store — no `docker compose` required.

## Install

1. Open the **Apps** tab (install **Community Applications** first if you have not already).
2. Search for **Smart Garage**.
3. Click **Install**.
4. Review the template:
   - **Web UI port** — default `3000`
   - **AppData** — default `/mnt/user/appdata/smart-garage` (SQLite DB + uploads)
   - **Max upload / image size** — optional
5. Click **Apply**, open the WebUI, **register**, add a vehicle.

## Settings

| Field | Default | Notes |
|-------|---------|-------|
| Web UI port | 3000 | Change if occupied |
| AppData | `/mnt/user/appdata/smart-garage` | Auto-created |
| Max upload (MB) | 25 | PDFs, receipts |
| Max image (MB) | 10 | Vehicle photos |
| Tankerkönig API key | empty | Optional live fuel prices for German filling stations — see [FUEL-PRICES.md](./FUEL-PRICES.md). The key is free but **reviewed by hand**, so it arrives by email days later; you can also paste it into **Settings → Fuel prices** in the app instead of here, with no restart. |
| SSO settings | empty | Optional OpenID Connect login — see [OIDC.md](./OIDC.md). Shown under **Advanced**. |

## Units

Smart Garage stores everything metric and converts for display. Under
**Settings → Regional** you can pick kilometres or **miles** and litres or
**US gallons** — with miles and gallons selected, fuel economy is shown as
**MPG**. Switching units never changes your stored data.

Under **Settings → Vehicle fields** you can switch off fields that do not apply
to you (HSN and TSN are German type-approval numbers, for example) and add your
own fields such as tire size.

## Updates

**Docker** → **smart-garage** → **Force Update** → restart

Uses `ghcr.io/flizzy27/smart-garage:latest`.

## Backup

| | Contains | Good for |
|---|---|---|
| **Automatic backup** | The whole database, all users | Undoing a mistake or a failed update |
| **JSON backup** (Settings → Data & export) | One user's data including photos and documents | Moving one user to another server |
| **Copy of AppData** | Everything | Disk failure, moving the server |

### Automatic backup

The app copies its database once a day while it keeps running, to
`/mnt/user/appdata/smart-garage/backups`. It keeps the newest 7 copies. Before an
update that changes the database it makes an extra copy and keeps the newest 3 of those.

Admins see the last backup and the last error under **Settings → Data & export**.
There they can also start a backup, change the number of copies and choose another folder.

**Photos and documents are not included.** They are in the `uploads` folder. Back it up
as well, for example with the **Appdata Backup** plugin.

The backups contain password hashes and the credentials for notifications. Do not put
them in a public share.

**Use another folder**, for example on a different disk:

1. **Docker** → **smart-garage** → **Edit** → **Add another Path**: container path
   `/backups`, host path for example `/mnt/user/backups/smart-garage`.
2. In the Unraid terminal: `mkdir -p /mnt/user/backups/smart-garage` and
   `chown 1001:1001 /mnt/user/backups/smart-garage`.
3. **Settings → Data & export** → folder `/backups` → **Save** → **Back up now**.

### Restore an automatic backup

Everything entered after the backup is lost.

1. **Docker** → stop **smart-garage**.
2. In the Unraid terminal, list the backups and pick one:

   ```sh
   cd /mnt/user/appdata/smart-garage
   ls -l backups
   ```

3. Move the current database aside. The files ending in `-wal` and `-shm` belong to it
   and must not stay next to the restored one. They may be missing, that is fine.

   ```sh
   mkdir -p before-restore
   mv smart-garage.db* before-restore/
   ```

4. Put the backup in place, with the name from step 2:

   ```sh
   cp backups/smart-garage-daily-2026-01-31T02-00-00Z.db smart-garage.db
   chown 1001:1001 smart-garage.db
   ```

5. Start the container and check your data. Then delete the `before-restore` folder.

To go back to an older version after an update, use a `before-update` copy and set the
**Repository** in the template to that version, for example
`ghcr.io/flizzy27/smart-garage:v0.14.0`. With `latest`, the update runs again.

### Copy AppData

1. **Docker** → stop **smart-garage** (a copy taken while it runs can be incomplete).
2. Copy `/mnt/user/appdata/smart-garage`.
3. Start the container.

To restore, stop the container, replace the folder with your copy, run
`chown -R 1001:1001 /mnt/user/appdata/smart-garage` and start it again.

## Troubleshooting

| Problem | Solution |
|---------|----------|
| App not in **Apps** search | Update Community Applications, then search again |
| Pull error | Ensure GHCR package is public (GitHub → Packages) |
| Port conflict | Use 3001 or another free port in the template |
| Container exits on start | Open the log. For `no write access`, run the two commands shown there. For `mounted read-only`, set the AppData path to **Read/Write** in the template. Otherwise update via **Force Update** |
| Shows **unhealthy** right after installing | The first start loads the vehicle catalog, which usually takes less than a minute. The log shows the progress |
| Notifications not arriving | Check **Settings → Notifications**: provider enabled, credentials saved, quiet hours not active. Delivery runs in the container — the browser does not need to be open. |

More: [INSTALL.md](./INSTALL.md)
