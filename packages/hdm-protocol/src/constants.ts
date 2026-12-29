/**
 * Verified SRC (ՊԵԿ) New-Generation ՀԴՄ TCP wire operation codes.
 *
 * CRITICAL: Op 6 prints & registers a return receipt.
 * Op 10 is a READ-ONLY lookup of returnable receipt data — NEVER use Op 10 to print a return.
 */
export const HDM_OP = {
  LIST: 1,
  LOGIN: 2,
  LOGOUT: 3,
  SALE_RECEIPT: 4,
  LAST_COPY: 5,
  RETURN_RECEIPT: 6,
  REPORT: 9,
  LOOKUP_RETURN: 10,
  CASH_IN_OUT: 11,
  /** ГНК v0.7.3 §4.4.1: 12 = получение даты и времени устройства; 13 = печать образца чека (не использовать для проверки связи). */
  DATE_TIME: 12,
  /** §4.4.1: 15 = список платёжных систем устройства. */
  PAYMENT_SYSTEMS: 15,
  /** §4.9: проверка одного кода маркировки, ничего не печатает и не продаёт. */
  CHECK_EMARK: 16,
} as const;

export type HdmOpCode = (typeof HDM_OP)[keyof typeof HDM_OP];

/** 6-byte UTF-8 magic prefix for 'ՀԴՄ' in the 12-byte SRC TCP header. */
export const HDM_HEADER_MAGIC = new Uint8Array([0xd5, 0x80, 0xd4, 0xb4, 0xd5, 0x84]);

/** Encryption algorithm required by SRC ՀԴՄ TCP protocol (NEVER AES). */
export const HDM_CIPHER = "des-ede3-ecb" as const;

/**
 * Имена того же шифра (3DES, режим ECB) в разных криптобиблиотеках: OpenSSL знает "des-ede3-ecb",
 * а BoringSSL внутри Electron — только "des-ede3" (иначе ошибка "Unknown cipher").
 */
export const HDM_CIPHER_NAMES = ["des-ede3-ecb", "des-ede3"] as const;

/** Receipt modes for Op 4 (SALE_RECEIPT). 2027 law requires mode 2 (itemized) for all retail sales. */
export const HDM_RECEIPT_MODE = {
  SIMPLE_LEGACY: 1,
  ITEMIZED: 2,
  PREPAYMENT: 3,
} as const;

export const HDM_REPORT_TYPE = {
  X_REPORT: 1,
  Z_REPORT: 2,
} as const;
