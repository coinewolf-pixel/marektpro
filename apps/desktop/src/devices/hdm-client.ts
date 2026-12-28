import { createHash, createCipheriv, createDecipheriv, getCiphers } from "node:crypto";
import des from "des.js";
import net from "node:net";
import {
  HDM_CIPHER,
  HDM_CIPHER_NAMES,
  HDM_HEADER_MAGIC,
  HDM_OP,
  buildReportPayload,
  buildReturnPayload,
  buildSalePayload,
  SALE_WIRE_VARIANTS,
  buildDiagnosticSimpleCashPayload,
  buildCashProbePayloads,
  toDecimalJson,
  type BuildReturnPayloadInput,
  type BuildSalePayloadInput,
  type HdmReportPeriod,
  type HdmTerminalConfig,
} from "@marketpro/hdm-protocol";

/**
 * Local LAN TCP ՀԴՄ Fiscal Printer Client.
 *
 * Protocol invariants:
 * - Encryption: 3DES/ECB/PKCS7 (HDM_CIPHER = 'des-ede3-ecb', NEVER AES)
 * - Magic header: D5 80 D4 B4 D5 84
 * - Op 4 = sale, Op 6 = print return, Op 9 = X/Z report, Op 10 = read-only lookup, Op 11 = cash in/out
 * - Op 12 = connection test / date-time ping (project HDM_OP.DATE_TIME)
 * - useExtPOS comes strictly from HdmConnectionConfig.terminalConfig
 */
export interface HdmConnectionConfig {
  host: string;
  port: number;
  password: string;
  cashierId: number;
  cashierPin: string;
  terminalConfig: HdmTerminalConfig;
  timeoutMs?: number;
  /** Держать сессию открытой между операциями (logout не отправляется). ՀԴՄ принимает одно соединение. */
  keepAlive?: boolean;
  /** Наличная часть отправляется как partialAmount (paidAmount=0): только для аппаратов, отклоняющих paidAmount (188). */
  cashViaPartial?: boolean;
}

export interface HdmFiscalResponse {
  rseq: number;
  crn: string;
  fiscal: string;
  total: number;
  raw?: Record<string, unknown>;
}

export interface HdmClient {
  printSale(input: Omit<BuildSalePayloadInput, "terminalConfig" | "seq">): Promise<HdmFiscalResponse>;
  printReturn(input: Omit<BuildReturnPayloadInput, "seq">): Promise<HdmFiscalResponse>;
  lookupReturnableReceipt(crn: string, receiptId: string): Promise<Record<string, unknown>>;
  /** X (1) или Z (2) за период: без дат аппарат печатает пустой отчёт. */
  printReport(reportType: 1 | 2, period: HdmReportPeriod): Promise<void>;
  cashInOut(amountAmd: number, isCashIn: boolean, description: string): Promise<void>;
  ping(): Promise<{ ok: boolean; detail: string }>;
  login(): Promise<void>;
  logout(): Promise<void>;
  diagnosticSimpleCash?(dep: number, amountAmd: number): Promise<string>;
  diagnosticCashMatrix?(dep: number, adgCode: string, unit: string): Promise<string>;
}

export const HDM_PROTOCOL_VERSION = 0x05;
export const HDM_REQUEST_HEADER_SIZE = 12;
export const HDM_RESPONSE_HEADER_SIZE = 11;
export const HDM_SUCCESS_CODE = 200;

export function derivePasswordKey(password: string): Buffer {
  return createHash("sha256").update(password, "utf8").digest().subarray(0, 24);
}

export function decodeSessionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 24) {
    throw new Error(`ՀԴՄ session key must be 24 bytes, got ${key.length}`);
  }
  return key;
}

/**
 * Имя 3DES-ECB в текущей криптобиблиотеке (Node/OpenSSL или Electron/BoringSSL).
 * null — встроенного шифра нет, тогда используется программная реализация des.js.
 */
export function resolveNativeCipher(available: readonly string[] = getCiphers()): string | null {
  return HDM_CIPHER_NAMES.find((name) => available.includes(name)) ?? null;
}

function softwareEde(type: "encrypt" | "decrypt", key: Buffer) {
  return des.EDE.create({ type, key: Array.from(key) });
}

export function encrypt3Des(plain: Buffer, key: Buffer, nativeCipher: string | null = resolveNativeCipher()): Buffer {
  if (key.length !== 24) {
    throw new Error("3DES key must be 24 bytes");
  }
  if (!nativeCipher) {
    const ede = softwareEde("encrypt", key);
    return Buffer.from([...ede.update(Array.from(plain)), ...ede.final()]);
  }
  const cipher = createCipheriv(nativeCipher, key, null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(plain), cipher.final()]);
}

export function decrypt3Des(encrypted: Buffer, key: Buffer, nativeCipher: string | null = resolveNativeCipher()): Buffer {
  if (key.length !== 24) {
    throw new Error("3DES key must be 24 bytes");
  }
  if (!nativeCipher) {
    const ede = softwareEde("decrypt", key);
    return Buffer.from([...ede.update(Array.from(encrypted)), ...ede.final()]);
  }
  const decipher = createDecipheriv(nativeCipher, key, null);
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

export function buildRequestHeader(op: number, encryptedLength: number): Buffer {
  if (encryptedLength < 0 || encryptedLength > 0xffff) {
    throw new Error("ՀԴՄ payload length out of range");
  }
  const header = Buffer.alloc(HDM_REQUEST_HEADER_SIZE);
  Buffer.from(HDM_HEADER_MAGIC).copy(header, 0);
  header.writeUInt16BE(HDM_PROTOCOL_VERSION, 6);
  header.writeUInt8(op, 8);
  header.writeUInt8(0x00, 9);
  header.writeUInt16BE(encryptedLength, 10);
  return header;
}

export function parseRequestHeader(header: Buffer): { op: number; length: number } {
  if (header.length < HDM_REQUEST_HEADER_SIZE) {
    throw new Error("ՀԴՄ request header truncated");
  }
  if (!header.subarray(0, 6).equals(Buffer.from(HDM_HEADER_MAGIC))) {
    throw new Error("ՀԴՄ request magic mismatch");
  }
  return {
    op: header.readUInt8(8),
    length: header.readUInt16BE(10),
  };
}

export interface HdmResponseHeader {
  protocolVersion: number;
  responseCode: number;
  length: number;
}

export function parseResponseHeader(header: Buffer): HdmResponseHeader {
  if (header.length < HDM_RESPONSE_HEADER_SIZE) {
    throw new Error("ՀԴՄ response header truncated");
  }
  return {
    protocolVersion: header.readUInt16BE(0),
    responseCode: header.readUInt16BE(5),
    length: header.readUInt16BE(7),
  };
}

export function buildResponseHeader(responseCode: number, encryptedLength: number): Buffer {
  const header = Buffer.alloc(HDM_RESPONSE_HEADER_SIZE);
  header.writeUInt16BE(HDM_PROTOCOL_VERSION, 0);
  header.writeUInt16BE(responseCode, 5);
  header.writeUInt16BE(encryptedLength, 7);
  return header;
}

export function usesPasswordKey(op: number): boolean {
  return op === HDM_OP.LIST || op === HDM_OP.LOGIN;
}

function encodeJson(payload: unknown): Buffer {
  if (payload === undefined || payload === null) {
    return Buffer.alloc(0);
  }
  return Buffer.from(JSON.stringify(payload), "utf8");
}

function decodeJson(buf: Buffer): Record<string, unknown> {
  const text = buf.toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

class SocketReader {
  private buffer = Buffer.alloc(0);
  private waiters: Array<{ size: number; resolve: (buf: Buffer) => void; reject: (err: Error) => void }> = [];
  private closedError: Error | null = null;

  constructor(private readonly socket: net.Socket) {
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.flush();
    });
    socket.on("error", (err) => this.fail(err));
    socket.on("close", () => this.fail(new Error("ՀԴՄ TCP connection closed")));
  }

  readExact(size: number, timeoutMs: number): Promise<Buffer> {
    if (this.buffer.length >= size) {
      const out = this.buffer.subarray(0, size);
      this.buffer = this.buffer.subarray(size);
      return Promise.resolve(out);
    }
    if (this.closedError) return Promise.reject(this.closedError);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.resolve !== wrappedResolve);
        reject(new Error("ՀԴՄ TCP timeout"));
      }, timeoutMs);
      const wrappedResolve = (buf: Buffer) => {
        clearTimeout(timer);
        resolve(buf);
      };
      const wrappedReject = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };
      this.waiters.push({ size, resolve: wrappedResolve, reject: wrappedReject });
    });
  }

  private flush(): void {
    while (this.waiters.length > 0) {
      const next = this.waiters[0]!;
      if (this.buffer.length < next.size) return;
      this.waiters.shift();
      const out = this.buffer.subarray(0, next.size);
      this.buffer = this.buffer.subarray(next.size);
      next.resolve(out);
    }
  }

  get isClosed(): boolean {
    return this.closedError !== null;
  }

  private fail(err: Error): void {
    this.closedError = err;
    const pending = this.waiters.splice(0);
    for (const waiter of pending) waiter.reject(err);
  }
}

export class TcpHdmClient implements HdmClient {
  readonly cipher = HDM_CIPHER;
  readonly magic = HDM_HEADER_MAGIC;
  private seq = 0;
  private sessionKey: Buffer | null = null;
  /**
   * Сессия оператора привязана к одному TCP-соединению: ключ сессии, выданный при входе (Op 2), действует
   * только на этом соединении. Поэтому все операции сессии идут по одному сокету; новое соединение =
   * новый вход. (На новом соединении аппарат отвечал кодом 102 «ошибка шифрования сессии».)
   */
  private socket: net.Socket | null = null;
  private reader: SocketReader | null = null;

  constructor(private readonly config: HdmConnectionConfig) {}

  /** Закрывает соединение и сбрасывает сессию. */
  close(): void {
    this.sessionKey = null;
    this.seq = 0;
    const socket = this.socket;
    this.socket = null;
    this.reader = null;
    if (socket) {
      socket.end();
      socket.destroy();
    }
  }

  private async ensureSocket(timeoutMs: number): Promise<{ socket: net.Socket; reader: SocketReader }> {
    if (this.socket && this.reader && !this.socket.destroyed && !this.reader.isClosed) {
      return { socket: this.socket, reader: this.reader };
    }
    this.close();
    // после перезапуска аппарат иногда принимает соединение не с первой попытки
    let socket: net.Socket | undefined;
    for (let attempt = 1; attempt <= 3 && !socket; attempt += 1) {
      try {
        socket = await this.connect(timeoutMs);
      } catch (err) {
        if (attempt === 3) throw err;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (!socket) throw new Error("ՀԴՄ connect failed");
    const reader = new SocketReader(socket);
    const connected = socket;
    socket.once("close", () => {
      if (this.socket === connected) {
        this.socket = null;
        this.reader = null;
        this.sessionKey = null;
      }
    });
    this.socket = socket;
    this.reader = reader;
    return { socket, reader };
  }

  nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  currentSeq(): number {
    return this.seq;
  }

  async login(): Promise<void> {
    const response = await this.exchange(HDM_OP.LOGIN, {
      password: this.config.password,
      cashier: this.config.cashierId,
      pin: this.config.cashierPin,
    });
    const key = response.key;
    if (typeof key !== "string" || !key) {
      throw new Error("ՀԴՄ login did not return a session key");
    }
    this.sessionKey = decodeSessionKey(key);
    this.seq = 0;
    // сведения об аппарате из ответа входа (без ключа сессии): модель/версия нужны для диагностики
    const { key: _k, ...rest } = response as Record<string, unknown>;
    this.loginInfo = JSON.stringify(rest).slice(0, 400);
  }

  private loginInfo = "";

  /** Время последней успешной операции (для индикатора статуса без обращения к аппарату). */
  lastOkAt = 0;
  /** Время последнего обрыва или таймаута. Отказ аппарата с кодом сюда не входит: связь при нём есть. */
  lastFailAt = 0;
  private okCashVariant: (typeof SALE_WIRE_VARIANTS)[number] | undefined;
  private okCardVariant: (typeof SALE_WIRE_VARIANTS)[number] | undefined;
  private chain: Promise<unknown> = Promise.resolve();

  /** Операции с аппаратом выполняются строго по очереди: параллельный запрос ломает сессию. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  isSessionActive(): boolean {
    return !!this.sessionKey && !!this.socket && !this.socket.destroyed;
  }

  /** Диагностика: простой чек наличными (mode 1) на малую сумму. Возвращает текст результата. */
  diagnosticSimpleCash(dep: number, amountAmd: number): Promise<string> {
    return this.serial(async () => {
      try {
        await this.ensureSession();
        const cmd = buildDiagnosticSimpleCashPayload(this.nextSeq(), dep, amountAmd);
        await this.exchange(cmd.op, cmd.payload, 45000);
        return "OK";
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    });
  }

  /** Диагностика: перебор форматов наличного чека. Первый принятый печатает один настоящий чек на 100 AMD. */
  diagnosticCashMatrix(dep: number, adgCode: string, unit: string): Promise<string> {
    return this.serial(async () => {
      const log: string[] = [];
      const labels = buildCashProbePayloads(1, dep, adgCode, unit).map((e) => e.label);
      for (let i = 0; i < labels.length; i++) {
        try {
          await this.ensureSession();
          const entry = buildCashProbePayloads(this.nextSeq(), dep, adgCode, unit)[i]!;
          await this.exchange(HDM_OP.SALE_RECEIPT, entry.payload, 45000);
          log.push(`${entry.label}: ACCEPTED (receipt printed)`);
          return log.join(" | ");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          log.push(`${labels[i]}: ${msg.replace(/^ՀԴՄ response /, "")}`);
          if (!/response code \d+/.test(msg)) return log.join(" | ");
        }
      }
      return log.join(" | ");
    });
  }

  /** Полное закрытие (выход из программы или смена настроек). */
  dispose(): void {
    this.close();
  }

  async logout(): Promise<void> {
    if (this.config.keepAlive) return;
    try {
      if (this.sessionKey) await this.exchange(HDM_OP.LOGOUT, { seq: this.nextSeq() });
    } finally {
      this.close();
    }
  }

  printSale(input: Omit<BuildSalePayloadInput, "terminalConfig" | "seq">): Promise<HdmFiscalResponse> {
    return this.serial(() => this.printSaleImpl(input));
  }

  private async printSaleImpl(input: Omit<BuildSalePayloadInput, "terminalConfig" | "seq">): Promise<HdmFiscalResponse> {
    // Validate classifier codes and departments before opening a TCP socket.
    buildSalePayload({
      ...input,
      seq: 1,
      terminalConfig: this.config.terminalConfig,
    });
    // сессия простаивала: проверяем лёгким запросом времени, что она жива (иначе чек ушёл бы в мёртвое соединение)
    if (this.sessionKey && Date.now() - this.lastOkAt > 30_000) {
      try {
        await this.exchange(HDM_OP.DATE_TIME, { seq: this.nextSeq() });
      } catch {
        this.close();
      }
    }
    const tried: string[] = [];
    let lastErr: unknown;
    // Аппараты по-разному разбирают необязательные поля. Код 188 = отказ до печати,
    // поэтому безопасно повторить с другим форматом запроса.
    // формат, который аппарат уже принял для такого типа оплаты, пробуем первым
    const cashOnly = input.paidAmountCard === 0;
    const known = cashOnly ? this.okCashVariant : this.okCardVariant;
    const order = known === undefined ? [...SALE_WIRE_VARIANTS] : [known, ...SALE_WIRE_VARIANTS.filter((v) => v !== known)];
    for (const variant of order) {
      // вариант 4 имеет смысл только если клиент дал больше суммы чека
      if (variant >= 8 || variant === 6) { if (input.paidAmountCard !== 0) continue; }
      if (variant === 4 && !((input.cashTendered ?? 0) > input.paidAmount && input.paidAmountCard === 0)) continue;
      await this.ensureSession();
      const cmd = buildSalePayload({
        ...input,
        cashAsPartial: this.config.cashViaPartial === true,
        seq: this.nextSeq(),
        wireVariant: variant,
        terminalConfig: this.config.terminalConfig,
      });
      if (cmd.op !== HDM_OP.SALE_RECEIPT) {
        throw new Error("Sale must use Op 4");
      }
      // useExtPOS приходит из настроек; единственное исключение - вариант 6 для чека без безналичной части
      if (variant !== 6 && variant < 8 && cmd.payload.useExtPOS !== this.config.terminalConfig.useExtPOS) {
        throw new Error("useExtPOS must come from terminal config");
      }
      try {
        // оплата картой ждёт, пока покупатель приложит карту: нужен длинный таймаут
        const response = await this.exchange(cmd.op, cmd.payload, (cmd.payload.paidAmountCard ?? 0) > 0 ? 120000 : undefined, variant === 7 || variant === 8 || variant === 10);
        const fiscal = this.toFiscal(response);
        if (cashOnly) this.okCashVariant = variant;
        else this.okCardVariant = variant;
        return fiscal;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const p = cmd.payload;
        const lines = p.items.map((i) => `${i.qty}x${i.price}/dep${i.dep}/adg${i.adgCode}/${i.unit}/code${i.productCode.length}/name${i.productName.length}`).join(",");
        tried.push(`v${variant}[cash=${p.paidAmount} card=${p.paidAmountCard ?? "-"} ext=${p.useExtPOS} items=${lines}]`);
        if (!/response code 188\b/.test(msg)) {
          throw new Error(`${msg} ${tried.join(" ")}`);
        }
      }
    }
    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    throw new Error(`${msg} tried: ${tried.join(" ")}`);
  }

  printReturn(input: Omit<BuildReturnPayloadInput, "seq">): Promise<HdmFiscalResponse> {
    return this.serial(() => this.printReturnImpl(input));
  }

  private async printReturnImpl(input: Omit<BuildReturnPayloadInput, "seq">): Promise<HdmFiscalResponse> {
    await this.ensureSession();
    // Always Op 6 (RETURN_RECEIPT), never Op 10
    const cmd = buildReturnPayload({ ...input, seq: this.nextSeq() });
    if (cmd.op !== HDM_OP.RETURN_RECEIPT) {
      throw new Error("Return print must use Op 6, never Op 10");
    }
    const response = await this.exchange(cmd.op, cmd.payload);
    return this.toFiscal(response);
  }

  lookupReturnableReceipt(crn: string, receiptId: string): Promise<Record<string, unknown>> {
    return this.serial(() => this.lookupReturnableReceiptImpl(crn, receiptId));
  }

  private async lookupReturnableReceiptImpl(crn: string, receiptId: string): Promise<Record<string, unknown>> {
    await this.ensureSession();
    return this.exchange(HDM_OP.LOOKUP_RETURN, {
      seq: this.nextSeq(),
      crn,
      receiptId,
    });
  }

  printReport(reportType: 1 | 2, period: HdmReportPeriod): Promise<void> {
    return this.serial(() => this.printReportImpl(reportType, period));
  }

  private async printReportImpl(reportType: 1 | 2, period: HdmReportPeriod): Promise<void> {
    const print = async (dateUnit: "ms" | "s") => {
      await this.ensureSession();
      const cmd = buildReportPayload({ seq: this.nextSeq(), reportType, ...period, dateUnit });
      await this.exchange(cmd.op, cmd.payload as unknown as Record<string, unknown>);
    };
    // неверный период отсекается до соединения с аппаратом
    buildReportPayload({ seq: 1, reportType, ...period });
    try {
      await print("ms");
    } catch (err) {
      // 170 «период длиннее двух месяцев» на заведомо коротком периоде: аппарат считает даты в секундах.
      // Отказ приходит до печати, поэтому повтор не даёт второго отчёта.
      if (!(err instanceof Error && /response code 170\b/.test(err.message))) throw err;
      await print("s");
    }
  }

  cashInOut(amountAmd: number, isCashIn: boolean, description: string): Promise<void> {
    return this.serial(() => this.cashInOutImpl(amountAmd, isCashIn, description));
  }

  private async cashInOutImpl(amountAmd: number, isCashIn: boolean, description: string): Promise<void> {
    await this.ensureSession();
    await this.exchange(HDM_OP.CASH_IN_OUT, {
      seq: this.nextSeq(),
      amount: amountAmd,
      isCashIn,
      cashierId: this.config.cashierId,
      description,
    });
  }

  /**
   * Проверка связи по шагам, чтобы было видно, где именно ошибка:
   * LIST (op 1, только пароль интеграции) -> LOGIN (op 2, оператор и PIN) -> TIME (op 12).
   */
  ping(): Promise<{ ok: boolean; detail: string }> {
    return this.serial(() => this.pingImpl());
  }

  private async pingImpl(): Promise<{ ok: boolean; detail: string }> {
    try {
      return await this.pingSteps();
    } finally {
      // проверка не должна оставлять оператора залогиненным и соединение открытым
      await this.logout().catch(() => undefined);
    }
  }

  private async pingSteps(): Promise<{ ok: boolean; detail: string }> {
    let step = "LIST";
    const fail = (err: unknown) => ({
      ok: false,
      detail: `${step}: ${err instanceof Error ? err.message : String(err)}`,
    });
    let operators = "";
    let deps = "";
    let listError = "";
    let listInfo = "";
    try {
      const list = await this.exchange(HDM_OP.LIST, { password: this.config.password });
      const body = ((list.list as Record<string, unknown> | undefined) ?? list) as { c?: Array<{ id?: number; name?: string }>; d?: unknown };
      if (body.d !== undefined) deps = `deps ${JSON.stringify(body.d).slice(0, 160)}`;
      const { c: _c, d: _d, ...listRest } = body as Record<string, unknown>;
      const listKeys = Object.keys(listRest).filter((k) => !/pass|pin|key|token/i.test(k));
      if (listKeys.length) listInfo = `list ${JSON.stringify(Object.fromEntries(listKeys.map((k) => [k, listRest[k]]))).slice(0, 300)}`;
      operators = (body.c ?? []).map((o) => `${o.id} ${o.name ?? ""}`.trim()).join(", ");
      // список операторов не секретен; если разобрать его не удалось, показываем ответ как есть для диагностики
      if (!operators) operators = `raw ${JSON.stringify(list).slice(0, 200)}`;
    } catch (err) {
      // список операторов нужен только для подсказки: если аппарат его не отдаёт, продолжаем проверку входа
      listError = err instanceof Error ? err.message : String(err);
    }
    try {
      step = "LOGIN";
      await this.ensureSession();
      step = "TIME";
      const response = await this.exchange(HDM_OP.DATE_TIME, { seq: this.nextSeq() });
      const time = typeof response.dt === "string" ? response.dt : "ok";
      // возможности аппарата для диагностики: платёжные системы (без секретов)
      let pay = "";
      try {
        const ps = await this.exchange(HDM_OP.PAYMENT_SYSTEMS, { seq: this.nextSeq() });
        pay = `pay ${JSON.stringify(ps).slice(0, 200)}`;
      } catch (err) {
        pay = `pay n/a (${err instanceof Error ? err.message : String(err)})`;
        if (!this.isSessionActive()) await this.ensureSession().catch(() => undefined);
      }
      const extra = [operators, deps, listInfo, this.loginInfo ? `login ${this.loginInfo}` : "", pay].filter(Boolean).join(" · ");
      return { ok: true, detail: extra ? `${time} · ${extra}` : time };
    } catch (err) {
      const result = fail(err);
      const extra = operators ? ` (operators: ${operators})` : listError ? ` (LIST: ${listError})` : "";
      return { ...result, detail: `${result.detail}${extra}` };
    }
  }

  private async ensureSession(): Promise<void> {
    if (!this.sessionKey) {
      await this.login();
    }
  }

  private toFiscal(response: Record<string, unknown>): HdmFiscalResponse {
    return assertConfirmedFiscalResponse(response);
  }

  private async exchange(op: number, payload: unknown, timeoutOverrideMs?: number, decimals = false): Promise<Record<string, unknown>> {
    // Печать чека/отчёта аппарат делает дольше обычных запросов: короткий таймаут давал
    // "TCP timeout" при уже напечатанном чеке (риск дубля при повторе).
    const base = this.config.timeoutMs ?? 8000;
    const printOps: number[] = [HDM_OP.SALE_RECEIPT, HDM_OP.RETURN_RECEIPT, HDM_OP.REPORT, HDM_OP.CASH_IN_OUT];
    const timeoutMs = timeoutOverrideMs ?? (printOps.includes(op) ? Math.max(base, 45000) : base);
    const { socket, reader } = await this.ensureSocket(timeoutMs).catch((err: unknown) => {
      this.lastFailAt = Date.now();
      throw err;
    });
    try {
      const key = usesPasswordKey(op) ? derivePasswordKey(this.config.password) : this.requireSessionKey();
      const encrypted = encrypt3Des(decimals ? Buffer.from(toDecimalJson(payload), "utf8") : encodeJson(payload), key);
      const header = buildRequestHeader(op, encrypted.length);
      socket.write(Buffer.concat([header, encrypted]));

      const responseHeaderBuf = await reader.readExact(HDM_RESPONSE_HEADER_SIZE, timeoutMs);
      const responseHeader = parseResponseHeader(responseHeaderBuf);
      const body = responseHeader.length > 0 ? await reader.readExact(responseHeader.length, timeoutMs) : Buffer.alloc(0);
      if (responseHeader.responseCode !== HDM_SUCCESS_CODE) {
        // аппарат иногда присылает в теле ошибки пояснение: пробуем расшифровать (без секретов)
        let extra = "";
        if (body.length > 0) {
          try {
            extra = ` ${JSON.stringify(decodeJson(decrypt3Des(body, key))).slice(0, 200)}`;
          } catch {
            extra = "";
          }
        }
        throw new Error(`ՀԴՄ response code ${responseHeader.responseCode}${extra}`);
      }
      this.lastOkAt = Date.now();
      if (body.length === 0) return {};
      return decodeJson(decrypt3Des(body, key));
    } catch (err) {
      // после любой ошибки соединение и сессия сбрасываются: следующая операция начнёт с нового входа
      if (!(err instanceof Error && err.message.includes("response code"))) this.lastFailAt = Date.now();
      this.close();
      throw err;
    }
  }

  private requireSessionKey(): Buffer {
    if (!this.sessionKey) {
      throw new Error("ՀԴՄ session is not established");
    }
    return this.sessionKey;
  }

  private connect(timeoutMs: number): Promise<net.Socket> {
    return new Promise((resolve, reject) => {
      if (!this.config.host.trim()) {
        reject(new Error("ՀԴՄ host is empty"));
        return;
      }
      const socket = net.connect({ host: this.config.host, port: this.config.port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`ՀԴՄ TCP connect timeout ${this.config.host}:${this.config.port}`));
      }, timeoutMs);
      socket.once("connect", () => {
        clearTimeout(timer);
        socket.setNoDelay(true);
        resolve(socket);
      });
      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }
}

export const HDM_NOT_CONFIGURED = "HDM_NOT_CONFIGURED";
export const HDM_MISSING_FISCAL = "HDM_MISSING_FISCAL";

export function isHdmEndpointConfigured(host: string | null | undefined, port: number | null | undefined): boolean {
  const trimmed = String(host ?? "").trim();
  const numericPort = Number(port);
  return trimmed.length > 0 && Number.isInteger(numericPort) && numericPort > 0 && numericPort <= 65535;
}

export function assertConfirmedFiscalResponse(response: Record<string, unknown>): HdmFiscalResponse {
  const rseq = Number(response.rseq);
  const crn = String(response.crn ?? "").trim();
  const fiscal = String(response.fiscal ?? "").trim();
  if (!Number.isInteger(rseq) || rseq <= 0 || !crn || !fiscal) {
    throw new Error(HDM_MISSING_FISCAL);
  }
  return {
    rseq,
    crn,
    fiscal,
    total: Number(response.total ?? 0),
    raw: response,
  };
}

/** @deprecated Use TcpHdmClient. Kept so existing imports continue to typecheck. */
export class TcpHdmClientStub extends TcpHdmClient {}
