# MarketPro Engineering & Domain Guardrails (CLAUDE.md)

This file defines mandatory rules for **Claude Code**, **Cursor**, and all human contributors working on **MarketPro** (`marketpro.am`).

---

## 1. Product Scope
- **Strictly retail shops and markets** (grocery, minimarkets, supermarkets, apparel, hardware, auto parts, pharmacies/cosmetics).
- **Shops that sell what they make themselves** (bakery, confectionery, deli counter) are retail too: recipes, production records and the 7 % production turnover tax live in `apps/cloud/src/lib/production.ts` and `tax-quarter.ts`. Guests eating on the premises are public catering: not covered.
- **No salons, no restaurants, no table maps, no bookings.** Do not add non-retail verticals or generic multi-vertical abstractions.

## 2. Mandatory Languages (i18n)
- Every user-facing string MUST exist in both **Armenian (`hy`)** and **Russian (`ru`)** inside `packages/shared/src/i18n.ts` (or the feature's typed i18n dictionary).
- **Zero hardcoded UI strings** in React components, error toasts, modal titles, or print templates.
- CI enforces 100% key parity between `hy` and `ru`.

## 3. Armenia 2027 ՀԴՄ Law (Government Decision N 1727-Լ of 26.11.2026)
- Every fiscal sale receipt MUST be **itemized** (`mode: 2`). Never print a single-line "Products / Ապրանքներ" summary receipt (`mode: 1`) for retail sales.
- `mode: 3` is allowed only for the `Կանխավճար` receipt: an advance on an order, or a customer paying a debt. It has no items. The advance is **not** revenue: it lives in `Advance` (cloud) and in `receipts` with type `advance` (till), and the sale that closes the order carries it in `prePaymentAmount`. Cash in the drawer always includes advances.
- Goods on credit are sold only to a customer with `creditLimitAmd > 0` (default 0, set in the cabinet). The sale is an ordinary itemized receipt printed when the goods leave; the unpaid part goes into `prePaymentAmount`, and the later payment is a `mode: 3` receipt without an order.
- Every fiscal receipt line MUST include:
  - A valid **4-digit `ԱՏԳ ԱԱ`** code (goods) from `data/classifiers/atg_aa_2026_official.json` (1,228 official headings) **OR** a valid **`ԱԴԳՏ`** service code (`NN.NN`, `kind: "service"`) from `data/classifiers/adgt_services_official.json` (322 official service classes).
  - A valid positive integer **tax department (`dep`)** configured on the ՀԴՄ device.
  - Non-empty `productName`, `unit`, positive `qty`, and non-negative `price`.
- **Hard block:** If any line item lacks a valid classifier code or `dep`, fiscal receipt printing MUST be blocked with a localized error before opening a TCP socket to the ՀԴՄ.
- Never send discount fields with value `0`; omit `discount` / `discountType` when no discount applies.

## 4. Exact SRC ՀԴՄ TCP Protocol Rules (Zero-Regression Guardrails)
All ՀԴՄ protocol logic MUST live in `packages/hdm-protocol`. Never duplicate protocol framing, op codes, or refund math inside `apps/desktop` or `apps/cloud`.

1. **Encryption:** Always **3DES/ECB/PKCS7** (never AES).
   - Key 1 (Ops 1 & 2): first 24 bytes of `SHA-256(hdmPassword)`.
   - Key 2 (all subsequent ops): Base64-decoded session key returned by Op 2 (`LOGIN`).
   - Header: 12 bytes starting with magic `D5 80 D4 B4 D5 84`, strictly increasing `seq` per session.
2. **Operation codes (never confuse Op 6 and Op 10):**
   - `4` = Print sale receipt (`SALE_RECEIPT`)
   - `6` = Print return receipt (`RETURN_RECEIPT`) — **registers and prints the refund**
   - `9` = X/Z report (`REPORT`: `reportType: 1` = X, `2` = Z)
   - `10` = Lookup returnable receipt (`LOOKUP_RETURN`) — **read-only query; NEVER use Op 10 to print a return!**
   - `11` = Cash drawer in/out (`CASH_IN_OUT`)
3. **`useExtPOS` flag:**
   - MUST be driven by the store/terminal configuration (`false` = card payment processed on the ՀԴՄ's built-in POS reader; `true` = external bank POS terminal).
   - **NEVER** hardcode `useExtPOS: card > 0` or `useExtPOS: true`.
4. **Mixed-payment refunds:**
   - MUST use `calculateRefundSplit()` from `@marketpro/hdm-protocol`.
   - Split proportionally between cash and card (or by explicit cashier-chosen method capped by remaining refundable cash/card).
   - **NEVER** dump the entire refund into `cashAmountForReturn` simply because `original.cash > 0`.

## 5. Strict Role-Based Access Control (RBAC)
Permissions are defined once in `packages/shared/src/rbac.ts`:
- `pos` — sell, scan barcodes, hold/resume queues, view retail sale prices.
- `pos_return` — process customer returns.
- `stock` — receive supplier invoices, write-offs, Excel import, create/edit/delete products.
- `cost_view` — view purchase cost prices, supplier invoices, and profit margins.
- `shift_admin` — print Z-report, close shift, cash reconciliation, edit store/ՀԴՄ settings.

**Dual enforcement rule:** Every server action / API route / IPC handler AND every UI button/control MUST check `hasPermission(role, permission)`. Never hide a button without server enforcement, and never enforce only on the server while leaving broken/unauthorized buttons visible to cashiers.

## 6. Offline-First & Windows `.exe` Rules
- Local **SQLite** (`better-sqlite3`, WAL mode) on the till is the primary source of truth during shifts.
- **Never block checkout when internet is down.** Barcode lookup, queue switching, cash/card checkout, and local LAN TCP ՀԴՄ printing must work 100% offline.
- Every mutating till event (sale, return, cash in/out, shift open/close) generates a **UUID v4 `idempotencyKey`** and writes atomically to both its domain table and `outbox_events` inside a single SQLite transaction.
- Background sync pushes `outbox_events` to `apps/cloud` (`/api/sync/push`) with idempotent upsert and exponential backoff.

## 7. Git & Quality Workflow
- **One feature or fix = one branch** (`feat/<slug>` or `fix/<slug>`) = **one PR**.
- **Never commit directly to `main`** after initial bootstrap.
- Before committing or opening a PR, ALWAYS run:
  ```bash
  npm run typecheck
  npm test
  ```
- Zero TypeScript errors and 100% passing unit tests are required for merge.

## 8. Retail Hardware Peripherals (`apps/desktop/src/devices/`)
All POS hardware integrations live exclusively in `apps/desktop/src/devices/` behind typed interfaces:
1. **USB/HID Barcode Scanner (`scanner.ts`)**: Global keyboard-wedge listener at the window level with fast inter-keystroke detection (< 50 ms) and auto-focus recovery so the cashier NEVER loses scanner focus even after clicking modals or buttons.
2. **Electronic Scales (`scales.ts`)**: Dual support — live weight polling over **Serial / COM port** (`serialport`, e.g. CAS/Shtrih-M/Massa-K) AND **EAN-13 prefix 20–29 weight label barcodes** parsed via `parseWeightBarcode()` from `@marketpro/shared`.
3. **Thermal Receipt Printer (`thermal-printer.ts`)**: **ESC/POS** over USB or LAN TCP (port 9100) for non-fiscal customer slips, kitchen/warehouse slips, and shelf price tags (58 mm / 80 mm).
4. **ՀԴՄ Fiscal Printer (`hdm-client.ts`)**: Direct local LAN TCP socket with **3DES/ECB/PKCS7** encryption using `HDM_OP` (4, 6, 9, 10, 11) and payload builders from `@marketpro/hdm-protocol`.
5. **Bank POS Terminal**: Driven by `terminalConfig.useExtPOS` (`false` = ՀԴՄ built-in card reader; `true` = external bank POS terminal).
