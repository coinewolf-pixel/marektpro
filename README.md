# MarketPro (`marketpro.am`)

Offline-first retail POS, warehouse management, and Armenia 2027 ՀԴՄ fiscal compliance platform built exclusively for retail shops and markets.

- **Languages:** Armenian (`hy`) and Russian (`ru`)
- **Desktop Till:** Windows `.exe` (Electron + Vite + React + SQLite + direct LAN TCP ՀԴՄ client)
- **Cloud Backoffice:** Multi-tenant SaaS (Next.js App Router + PostgreSQL / Prisma + idempotent sync API)

## Repository Structure

```text
marketpro/
├── CLAUDE.md                     # Mandatory engineering & domain guardrails (Claude Code + Cursor)
├── .cursorrules                  # Cursor IDE rules pointing to CLAUDE.md
├── data/classifiers/             # Official SRC/RA 2026–2027 classifiers (ԱՏԳ ԱԱ & ԱԴԳՏ)
├── docs/
│   ├── ARCHITECTURE.md           # Offline-first desktop + cloud sync architecture
│   └── HDM_PROTOCOL_2027.md      # Verified SRC ՀԴՄ TCP protocol & 2027 law reference
├── packages/
│   ├── hdm-protocol/             # SRC ՀԴՄ op codes, payload builders, mixed-refund math + tests
│   └── shared/                   # Weight barcodes (EAN-13 20–29), RBAC, offline outbox types, HY/RU i18n + tests
└── apps/
    ├── desktop/                  # Windows .exe (Electron + Vite + SQLite + NSIS + src/devices/ hardware drivers)
    └── cloud/                    # Next.js + Prisma multi-tenant backoffice & sync API
```

## Quick Start

```bash
npm install
npm run typecheck
npm test
```

## Windows installer download

The Owner Cabinet (`/app` Dashboard and `/app/settings`) downloads `MarketPro-POS-Setup.exe` from `GET /api/download/windows`. That route requires a logged-in session.

The Windows build puts the installer on the server itself (`POST /api/releases`, signed by GitHub Actions); `WINDOWS_INSTALLER_PATH` or `WINDOWS_INSTALLER_URL` are only needed to override it. Installers are not published on GitHub. The update feed `/api/desktop/updates/*` answers 401 to everybody except a till with its shop key, a logged-in user and an accountant (`apps/cloud/src/lib/program-access.ts`). If there is no installer, the route returns `503`.

Public marketing pages (`/` and the footer) keep Register / Login CTAs only. The Windows `.exe` itself does not offer a download button.

## Guardrails

Before making any change, read [`CLAUDE.md`](./CLAUDE.md). All work happens on feature branches (`feat/...`, `fix/...`) and must pass `npm run typecheck` and `npm test`.
