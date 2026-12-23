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

**Settings → Data & export** in the app, or copy the whole AppData folder:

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
| Container exits on start | Open the log. For `no write access`, run `chown -R 1001:1001 /mnt/user/appdata/smart-garage`; otherwise update via **Force Update** |
| Shows **unhealthy** right after installing | The first start loads the vehicle catalog, which can take several minutes. The log shows the progress |
| Notifications not arriving | Check **Settings → Notifications**: provider enabled, credentials saved, quiet hours not active. Delivery runs in the container — the browser does not need to be open. |

More: [INSTALL.md](./INSTALL.md)
