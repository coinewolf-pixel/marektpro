# Armenia ՀԴՄ Protocol & 2027 Law Reference

Combined verified reference for **MarketPro** based on RA Government Decision **N 1727-Լ (26.11.2026)** and the official SRC (ՊԵԿ) New-Generation ՀԴՄ TCP Integration Protocol.

---

## 1. 2027 Itemized Receipt Law (Decision N 1727-Լ amending N 1976-Ն)

Every fiscal receipt (except prepayment receipts) MUST list each item individually:
- Product name + **4-digit `ԱՏԳ ԱԱ`** code (for goods, from `data/classifiers/atg_aa_2026_official.json`).
- Service name + **`ԱԴԳՏ`** code `NN.NN` (for services with `kind: "service"`, from `data/classifiers/adgt_services_official.json`).
- Quantity (`qty`) and unit of measure (`unit`, e.g., `հատ`, `կգ`, `լ`).
- Single-line summary receipts (`mode: 1`, "Ապրանքներ / Товары") are prohibited for retail sales.

### Phased Enforcement Deadlines (updated 24.12.2026)
| Effective Date | Scope |
|---|---|
| **01.01.2027** | VAT payers; all businesses with annual turnover >= 24M AMD in any year 2022–2026; service providers (except catering). |
| **01.02.2027** | Remaining shops & catering in Yerevan. |
| **01.04.2027** | Other cities of Armenia. |
| **01.07.2027** | Remaining settlements. |

**MarketPro Policy:** Enforce full itemized receipts (`mode: 2`) with valid classifier codes for **all** stores from day one.

### Additional 2027 Requirements
- **Unified cashless receipt:** POS terminal data printed on the ՀԴՄ receipt (from 05.01.2027 for ՀԴՄ with built-in card acceptance; from 01.04.2027 for all cashless operations).
- **QR code** on fiscal receipt for buyer verification.
- **Return receipt (`վերադարձի կտրոն`):** Must be printed at the moment of return via Op `6`.

---

## 2. SRC TCP Wire Protocol

- **Transport:** Raw TCP socket to the ՀԴՄ device's LAN IP and configured integration port (enable *«Արտաքին ծրագրերի հետ ինտեգրացիա»* on the device).
- **Encryption:** **3DES / ECB / PKCS7** (NEVER AES).
  - **Key 1 (Ops 1 & 2):** First 24 bytes of `SHA-256(password)`.
  - **Key 2 (All other ops):** Base64-decoded session `key` returned by Op `2` (`LOGIN`).
- **Request Header (12 bytes):**
  - Bytes 0–5: Magic identifier `D5 80 D4 B4 D5 84` (UTF-8 `ՀԴՄ`)
  - Protocol version, operation code (1 byte), payload length.
- **Sequence number (`seq`):** Strictly increasing integer within each authenticated session.

---

## 3. Verified Operation Codes (`HDM_OP`)

| Code | Constant | Description |
|---:|---|---|
| `1` | `LIST` | Get list of operators (cashiers) and tax departments (`dep`) |
| `2` | `LOGIN` | Authenticate operator (`password`, `cashier`, `pin`) -> returns session `key` |
| `3` | `LOGOUT` | Close operator session |
| `4` | `SALE_RECEIPT` | Print fiscal sale receipt (`mode: 2` itemized) |
| `5` | `LAST_COPY` | Print copy of last receipt |
| `6` | `RETURN_RECEIPT` | **Print & register return receipt** (full, partial by amount, or partial by `returnItemList`) |
| `9` | `REPORT` | Print report: `reportType: 1` = X-report, `reportType: 2` = Z-report. `startDate` and `endDate` are **mandatory**: without them the device prints an empty period (`00-01-00`) and "no transactions". Built by `buildReportPayload()`: milliseconds, at most two months (error 170), no filters (more than one is error 169). The manual does not state the unit; if a device answers 170 to a short period, the client repeats once in seconds |
| `10` | `LOOKUP_RETURN` | **Read-only** lookup of original returnable receipt data by `crn` + `receiptId` |
| `11` | `CASH_IN_OUT` | Cash drawer deposit (`isCashIn: true`) / withdrawal (`isCashIn: false`) |
| `13` | `DATE_TIME` | Get device date/time / test check (per firmware revision) |

> **CRITICAL:** Operation `10` is **strictly read-only** (*«ՀԴՄ վերադարձվող կտրոնի ստացում»*). It registers nothing. To print and register a customer refund, ALWAYS send **Operation `6`** (*«ՀԴՄ վերադարձի կտրոնի տպում»*).

---

## 4. Sale Receipt Payload (Operation `4`, `mode: 2`)

```json
{
  "seq": 15,
  "mode": 2,
  "paidAmount": 2790,
  "paidAmountCard": 0,
  "partialAmount": 0,
  "prePaymentAmount": 0,
  "useExtPOS": false,
  "partnerTin": null,
  "items": [
    {
      "dep": 1,
      "qty": 2,
      "price": 1395,
      "productCode": "000036",
      "productName": "Կաթնաշոռ",
      "adgCode": "0406",
      "unit": "հատ",
      "discount": 10,
      "discountType": 1
    }
  ]
}
```

### Mandatory Sale Rules
- `useExtPOS`: Driven strictly by terminal configuration:
  - `false` — ՀԴՄ triggers its own built-in cashless/POS application when `paidAmountCard > 0`.
  - `true` — Card payment was already approved on an external bank POS terminal.
- Never include `discount` / `discountType` when discount is `0`.
- `partnerTin`: 8-digit buyer TIN string or `null`.
- **Exact money (§4.5.4):** amounts have at most 2 decimals, quantities 3, every result rounds half up to 0.01. The device computes the total itself and refuses a payment that differs (152, 167, 168), so the till, the site and the receipt all use `lineMoney()` / `sumMoney()` from `@marketpro/shared`. Never round a weighed or discounted line to whole drams.
- `discountType`: `1` = percent, `2` = amount per unit, `4` = amount for the whole line. `fiscalDiscount()` sends `4` when a percent could round differently on the device.
- `productName`, `productCode`, `unit`: at most 50 characters (161, 162, 163). `buildSalePayload()` shortens them; the till's own records keep the full name.

### When the device does not answer
A lost connection after Op 4 or Op 6 does not mean the receipt was not printed. The till writes `fiscal_pending` before printing and removes it in the same transaction that stores the receipt. On silence it reads the next receipt number with Op 10: found with the same total → recorded; the last known receipt is readable and the next is not → not printed (cash only); otherwise the cashier answers from the paper.

---

## 5. Return Receipt Payload (Operation `6`)

```json
{
  "seq": 16,
  "crn": "31008940",
  "returnTicketId": 205,
  "cashAmountForReturn": 1000,
  "cardAmountForReturn": 500,
  "prePaymentAmountForReturn": 0,
  "returnItemList": [
    { "rpid": 0, "quantity": 1 }
  ]
}
```

### Mandatory Refund Split Rules
- For mixed-payment receipts (`original.cash > 0` and `original.card > 0`), compute `cashAmountForReturn` and `cardAmountForReturn` using `calculateRefundSplit()` in `@marketpro/hdm-protocol`.
- Cash refunded must NEVER exceed `original.cash - alreadyReturnedCash`.
- Card refunded must NEVER exceed `original.card - alreadyReturnedCard`.
- `returnItemList` and the amounts are sent only for a partial return. A whole receipt is returned by its number (`whole: true`); this is also the only way to return a receipt paid with `partialAmount` (error 179).
