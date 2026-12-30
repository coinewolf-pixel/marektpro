/**
 * Чек, который лежит в памяти ՀԴՄ (Op 10, §4.5.6 руководства v0.7.3). Аппарат отдаёт его целиком: так касса
 * узнаёт о продажах, пробитых прямо на нём, без программы.
 */
export interface DeviceReceiptLine {
  rpid: number;
  code: string;
  name: string;
  adgCode: string;
  dep: number;
  unit: string;
  qty: number;
  priceAmd: number;
  /** Сколько заплачено за строку, уже со скидкой. */
  totalAmd: number;
}

export interface DeviceReceipt {
  crn: string;
  rseq: number;
  /** unreadable: номер занят, но содержимое аппарат не отдаёт. */
  kind: "sale" | "return" | "prepayment" | "unreadable";
  /** ISO; пусто, если аппарат не назвал время. */
  createdAt: string;
  totalAmd: number;
  cardAmd: number;
  /** Пусто у простого чека: в нём только сумма, без товаров. */
  lines: DeviceReceiptLine[];
  marks: string[];
  /** Номер чека, который вернули. */
  returnOf: number;
}

const KIND: Record<string, DeviceReceipt["kind"]> = { "0": "sale", "2": "return", "3": "prepayment" };

// числа приходят и числами, и строками
function num(value: unknown): number {
  const parsed = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

/** В образце руководства секунды, у аппаратов встречаются миллисекунды. */
function isoTime(value: unknown): string {
  const stamp = num(value);
  if (stamp <= 0) return "";
  return new Date(stamp > 1e11 ? stamp : stamp * 1000).toISOString();
}

/**
 * Отказ Op 10 словами: номера нет, номер есть, но такой чек не показывают, или с самой связью что-то не так.
 * 182: это чек возврата; 158, 172, 177, 179: чек есть, вернуть его нельзя, поэтому и не отдан.
 */
export function storedRefusal(code: number): "absent" | "return" | "unreadable" | "failure" {
  if (code === 182) return "return";
  if ([158, 172, 177, 179].includes(code)) return "unreadable";
  // 10x–12x: шифр, вход, оператор; 155, 156, 185: аппарату нужна синхронизация
  return code <= 121 || [155, 156, 185].includes(code) ? "failure" : "absent";
}

/** Чек, про который известен только номер. */
export function closedReceipt(crn: string, rseq: number, kind: "return" | "unreadable"): DeviceReceipt {
  return { crn, rseq, kind, createdAt: "", totalAmd: 0, cardAmd: 0, lines: [], marks: [], returnOf: 0 };
}

export function parseDeviceReceipt(crn: string, rseq: number, raw: Record<string, unknown>): DeviceReceipt {
  const rows = Array.isArray(raw.totals) ? (raw.totals as Array<Record<string, unknown>>) : [];
  return {
    crn,
    rseq,
    kind: KIND[text(raw.saleType) || "0"] ?? "prepayment",
    createdAt: isoTime(raw.time),
    totalAmd: num(raw.ta),
    cardAmd: num(raw.card),
    lines: rows.map((row, index) => ({
      rpid: row.rpid === undefined || row.rpid === null ? index : num(row.rpid),
      code: text(row.gc),
      name: text(row.gn),
      adgCode: text(row.adg),
      dep: num(row.did),
      unit: text(row.mu),
      qty: num(row.qty),
      priceAmd: num(row.p),
      totalAmd: num(row.tt),
    })),
    marks: Array.isArray(raw.eMarks) ? raw.eMarks.map(String).filter(Boolean) : [],
    returnOf: num(raw.ref),
  };
}
