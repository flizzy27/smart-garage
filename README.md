<div align="center">

<img src="templates/icon.png" alt="Smart Garage" width="128" />

# Smart Garage

**Your vehicles. Your data. Your NAS.**

Self-hosted vehicle management for **Unraid** and homelab — maintenance, fuel, costs, and documents in one Docker container.

[![Release](https://img.shields.io/github/v/release/flizzy27/smart-garage?style=flat-square)](https://github.com/flizzy27/smart-garage/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![GHCR](https://img.shields.io/badge/image-ghcr.io-blue?style=flat-square)](https://github.com/flizzy27/smart-garage/pkgs/container/smart-garage)

[Install](#-install) · [Features](#-features) · [Updates](#-updates) · [Changelog](CHANGELOG.md) · [Report issue](https://github.com/flizzy27/smart-garage/issues)

</div>

---

## Why Smart Garage?

Most vehicle apps live in the cloud — your service history, receipts, and fuel data on someone else's server. **Smart Garage** runs entirely on your **Unraid box or homelab**: one container, one data folder, no subscription.

Built for people who want a clean garage dashboard without handing their data to a third party.

## ✨ Features

| | |
|---|---|
| 🚗 **Vehicles** | Profiles, photos, specs from the built-in catalog or manual entry, modifications, odometer quick-update |
| 🔧 **Maintenance** | Schedules, service log with parts, fluids & receipts, overdue/due-soon dashboard, printable service book |
| 🛡️ **TÜV / HU & AU** | Inspection due dates with push reminders ahead of time |
| ⛽ **Fuel** | Quick fill-up (editable, partial fills, receipts), consumption analytics (L/100 km **or MPG**), projected annual usage, charts |
| 🧭 **Odometer** | Log readings over time, distance per month, yearly projection, charts |
| 🧮 **Fuel calculator** | Route planner (your location or type-ahead address search → road distance), trip cost, split per person, tank & range, commute per month/year, vehicle comparison, "is the cheaper station worth the detour?", mileage reimbursement — collapsible cards that remember what you typed |
| 📍 **Live fuel prices** | Pump prices around you by GPS or address, radius slider, your grade (E5/E10/Diesel), cheapest-first, brand filter, manual + auto refresh. Germany, via a free [Tankerkönig](https://onboarding.tankerkoenig.de/) key entered in the app or the container — see [docs/FUEL-PRICES.md](docs/FUEL-PRICES.md) |
| 💶 **Expenses & costs** | Fuel, maintenance, modifications and insurance per vehicle, calendar year and kilometre, currencies kept apart |
| 📋 **Insurance** | Policies, SF class, premiums, reminders before a policy ends or renews |
| 📄 **Documents** | Store invoices and PDFs per vehicle |
| 🕓 **History** | One timeline for services, fill-ups and odometer updates |
| 🔔 **Notifications** | Push alerts via **Pushover** or **Telegram** — delivered by a background worker, no open browser tab needed |
| 📝 **Notes & wishlist** | Markdown notes linked to vehicles or services, plus planned purchases |
| 👨‍👩‍👧 **Family garage** | Share vehicles with other users (view or edit); documents, receipts and notes stay private |
| 💾 **Backup** | Automatic daily database backup, JSON export with restore, CSV export of expenses |
| 📱 **Installable (PWA)** | Add to home screen on iOS, Android, desktop Chrome/Edge |
| 🎨 **Personal** | Dark/light mode, 9 design presets, custom background with adjustable blur |
| 🌍 **Languages & units** | English & German · kilometres or **miles** · litres or **US gallons** · your currency |
| 🧩 **Your fields** | Hide fields you don't need (HSN/TSN, VIN…) and add custom ones like tire size |
| 👤 **Multi-user** | Open local registration, per-user data + sharing, optional **OIDC single sign-on** |
| 📦 **Simple ops** | Single Docker image, SQLite on `/data`, no extra database container |

## 🖥️ Install

### Unraid — Community Applications

Smart Garage is available in the **Unraid Community Applications** store. No `docker compose` required.

1. Open the **Apps** tab (Community Applications must be installed).
2. Search for **Smart Garage**.
3. Click **Install** and review the template settings:
   - **Web UI port** — default `3000` (change if that port is in use)
   - **AppData** — default `/mnt/user/appdata/smart-garage` (database + uploads; created automatically)
   - **Upload limits** — optional, defaults are fine for most users
4. Click **Apply**, then open the WebUI (or `http://<unraid-ip>:<port>/`).
5. **Register** your account (first user becomes admin) and add your first vehicle.

**Updates:** Docker → **smart-garage** → **Force Update** (pulls `ghcr.io/flizzy27/smart-garage:latest`).

More detail: **[docs/UNRAID.md](docs/UNRAID.md)**

### Docker — Linux, NAS, homelab (no Unraid)

Use the pre-built image from GitHub Container Registry. You need a persistent volume mounted at `/data` inside the container.

**`docker run`:**

```bash
docker run -d \
  --name smart-garage \
  --restart unless-stopped \
  -p 3000:3000 \
  -v smart-garage-data:/data \
  -e DATABASE_URL=file:/data/smart-garage.db \
  -e UPLOAD_DIR=/data/uploads \
  -e MAX_UPLOAD_SIZE_MB=25 \
  -e MAX_IMAGE_SIZE_MB=10 \
  ghcr.io/flizzy27/smart-garage:latest
```

Open `http://localhost:3000/` (or your host IP), register, and add a vehicle.

**Docker Compose** (optional):

```bash
docker compose up -d
```

Uses the same image and a named volume — see [docker-compose.yml](docker-compose.yml).

Image: `ghcr.io/flizzy27/smart-garage:latest`

Full ops guide: **[docs/INSTALL.md](docs/INSTALL.md)**

## Updates

| Channel | Image tag | When updated |
|---------|-----------|--------------|
| **Stable (default)** | `ghcr.io/flizzy27/smart-garage:latest` | Version release tags only (`v0.15.0`, …) — CI must pass first |
| **Development** | `ghcr.io/flizzy27/smart-garage:development` | Every push to `main` after CI passes |

| Platform | Stable update | Dev preview |
|----------|---------------|-------------|
| **Unraid** | Docker → **Force Update** (uses `:latest`) | Change repository tag to `:development` in container settings |
| **Docker** | `docker pull ghcr.io/flizzy27/smart-garage:latest` | `docker pull ghcr.io/flizzy27/smart-garage:development` |

**Promote to stable:** when a dev build is approved, tag a release (`git tag v0.10.1 && git push origin v0.10.1`). That publishes `:latest`.

Pin a version: `ghcr.io/flizzy27/smart-garage:v0.15.0`

## 💾 Backup

**Automatic backup:** the database is copied to `/data/backups` once a day and before updates that change it. Photos and documents are not included. Admins see the status under Settings → **Data & export**. How to restore: [docs/UNRAID.md](docs/UNRAID.md#restore-an-automatic-backup).

**In-app backup:** Settings → **Data & export** — download a full JSON backup (restorable) or a CSV export of expenses.

**Manual backup** — archive your AppData / volume:

```
/data/
├── smart-garage.db    # all app data
└── uploads/           # images & documents
```

On Unraid: `/mnt/user/appdata/smart-garage`

## 📚 Documentation

| Doc | Description |
|-----|-------------|
| [docs/UNRAID.md](docs/UNRAID.md) | Unraid install & troubleshooting |
| [docs/INSTALL.md](docs/INSTALL.md) | Backup, restore, updates |
| [docs/OIDC.md](docs/OIDC.md) | Optional single sign-on (Pocket ID, Authentik, Keycloak…) |
| [docs/FUEL-PRICES.md](docs/FUEL-PRICES.md) | Optional live fuel prices (Tankerkönig key, coverage, privacy) |
| [docs/CA-SUBMISSION.md](docs/CA-SUBMISSION.md) | Community Applications submission packet |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [SECURITY.md](SECURITY.md) | Security policy |

## 🏗️ Tech

Next.js 16 · React 19 · SQLite · Prisma · Tailwind CSS 4 · next-intl

Single **standalone** Docker image (~production-ready for homelab scale).

## 📄 License

[MIT](LICENSE) — Copyright (c) 2026 [flizzy27](https://github.com/flizzy27)

---

<div align="center">
<sub>Made for homelab & Unraid · No cloud required</sub>
</div>
