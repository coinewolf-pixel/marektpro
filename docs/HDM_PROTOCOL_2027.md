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
| `12` | `DATE_TIME` | Get device date/time (`13` prints a sample receipt, never use it as a connection test) |
| `16` | `CHECK_EMARK` | Check one E-Mark code (`eMark`), prints nothing (§4.9) |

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

### E-Mark codes (`eMarks`, §4.5.4 and §4.5.7)
Since 01.01.2027 most groceries, sweets, frozen food, cosmetics, phones, tyres and medical goods carry a Data Matrix / QR marking code (tobacco since 15.03.2023, more groups from 01.04.2027). The till MUST send the code of every sold unit with the sale receipt; the code leaves circulation.
- `eMarks`: array of strings at the top level of Op 4 and Op 6, one per unit. Never sent when there are none, never with a prepayment (194).
- Each code: 29–110 characters, ASCII 33–126 plus the separator GS (29, `\u001d` in JSON). Case and every sign matter. Refusals: 195 (bad code), 196 (another country).
- Forms: `01` + GTIN-14 + `21` + serial + GS + `91`/`92`/`93` + check; cigarette pack: 29 characters, GTIN-14 + serial 7 + price 4 + check 4.
- Parsing, the barcode behind the code and the rules of the cart live in `packages/shared/src/emark.ts`; keyboard-wedge reading (any layout, Caps Lock, GS as Ctrl+], F8 or Alt+029) in `scan-buffer.ts`; the camera in `packages/camera`.
- The device never hands over what its own scanner read: §4.4.1 has no such operation. A scanner plugged into the ՀԴՄ must be moved to the till (USB or Bluetooth HID).
- Pauses between scanner keys are measured by `event.timeStamp` (`pressedAt()`), never by `Date.now()`: a slow phone handles keys later than they were pressed.
- One code is sold once: table `emarks` in the till's SQLite. A return frees it and finds the receipt by the pack itself.
- A missing code never blocks the sale: the cashier sees which packs are left and may sell without it.

### Receipts punched on the device itself
A device in standard mode sells without the program (its own keyboard, its own scanner) and tells nobody. Its memory keeps every receipt, and Op 10 returns one whole by number: goods, codes, quantities, sums, card part, E-Mark codes. «Devices → Receipts punched on the ՀԴՄ» (`main/device-sales.ts`, `parseDeviceReceipt`) uses that:
- The device works either in standard or in integration mode (§3), so this is not live: sell on the device, switch «Integration» on, press the button.
- Numbers are read in order from the last handled one (`meta.deviceRead`), numbers the till already has are skipped, two missing numbers in a row are tolerated. Nothing is printed.
- A line is matched by barcode, then by exact name. A short device code («001») alone proves nothing. An unknown item becomes a product only with a valid ԱՏԳ code and department from the receipt.
- Sums are taken from the receipt to the hundredth, never recalculated (`paidAmd`).
- Receipts without goods, prepayments and returns of unknown receipts are listed and logged, never guessed.
- The same device receipt is counted once in the cabinet even if two tills read it (`crn` + `rseq`).
- Automatic mode (`DeviceSalesLive`, setting `deviceSalesAuto`, off by default): every 5 s, only with an open shift and nothing printing, one Op 10 for the next number in the session that is already open. A refusal «no such receipt» keeps the session: a new login per check used to freeze the device. After a failure the next try is in a minute.
- `storedRefusal()`: 182 = the number is a return, 158/172/177/179 = exists but is not shown, 10x–12x, 155, 156, 185 = a real failure, the rest = no such receipt.
- Not yet confirmed on a real device: whether Op 10 returns receipts punched without the program, and whether the device lets the cashier sell on it while «Integration» is on. If it does not, the scanner goes to the phone (Bluetooth or USB-OTG) or the phone camera scans.

### Advances for orders (`mode: 3`, §4.5.4)

Decision N 1976-Ն: a receipt with the word `Կանխավճար` is printed at the moment the money is taken, its use is shown on the receipt of the sale, and it is given back only by a return receipt.

- **Taking an advance:** `mode: 3`, `items: []`, the sum in `paidAmount` / `paidAmountCard`, no `eMarks`, no `partialAmount`. A device that answers `187` to an empty list gets the same receipt with `items: null` once.
- **Giving the order out:** an ordinary `mode: 2` sale with every line; `prePaymentAmount` is the advance used, and `paidAmount + paidAmountCard + prePaymentAmount` equals the total. When the advance covers everything both paid amounts are `0`.
- **Giving the advance back:** Op `6` with the number of the advance receipt, whole. Each advance has its own return receipt.
- **Returning a sale that used an advance:** whole only. The advance belongs to the order again and can be used or given back.
- In Op `10` answers an advance has `saleType: 3`: after a lost answer a sale of the same sum is never taken for it.
- An advance larger than the sale is refused before printing (`ORDER_OVERPAID`), and more than the rest of the order is never taken (`ADVANCE_AMOUNT`).

### Goods on credit («Հետվճար»)

The sale is printed in full when the goods leave; the part that is not paid goes into `prePaymentAmount`, and a `Կանխավճար` receipt (`mode: 3`) is printed when the customer pays. This is how accountants describe deferred payment on a ՀԴՄ; the decision itself has no separate rule for it, so the feature is off until the owner sets a limit in the card of the customer.

- Limit and debt are checked before printing: `CREDIT_OFF`, `CREDIT_LIMIT`, `CREDIT_AMOUNT`.
- Returned goods reduce the debt first (`prePaymentAmountForReturn`), money is given back only for the part that was paid.
- A payment taken by mistake is returned whole with Op `6`, and the debt is as it was.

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
