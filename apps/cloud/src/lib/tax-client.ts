import https from "node:https";
import tls from "node:tls";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { openTunnel } from "./tax-tunnel";

/**
 * Связь с e-Invoicing налоговой. Адреса и вызовы: пакет «invoice_package» на src.am и описание службы входа (WSDL).
 * Здесь только чтение: войти, получить список, скачать счёт. Подписать, отменить или создать документ отсюда нельзя.
 *
 * В пакете налоговой вход указан по http. Служба отвечает и по https, поэтому пароль уходит только так:
 * запасного http нет, переадресация запрещена.
 */
const LOGIN_URL = "https://ews.taxservice.am/taxsystem-fe-ws/taxpayer/loginService";
const SITE = "https://e-invoicing.taxservice.am";
const LIST = "invoice/invoice-list";
const EXPORT = "dispatcher/xml-export";
const TIMEOUT_MS = 30_000;
export const TAX_PAGE = 100;

/** rejected: налоговая не приняла логин или пароль. offline: не ответила. refused: ответила отказом на запрос. till: для входа нужна включённая касса. */
export class TaxError extends Error {
  constructor(readonly kind: "rejected" | "offline" | "refused" | "till", message: string) {
    super(message);
  }
}

export interface TaxListItem {
  id: string;
  serialNo: string;
  status: string;
  /** Когда выписан: черновик мог пролежать у поставщика месяц. */
  issuedAt: string;
  correctionState: string;
  supplierTin: string;
  supplierName: string;
  buyerTin: string;
  buyerName: string;
  deliveredAt: string;
  total: number;
}

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u001f]/g, "");
const clean = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, 300);

/** Причина сбоя словами Node: «CERT_HAS_EXPIRED», «ENOTFOUND», «TimeoutError». Адреса и пароля в ней нет. */
function reason(error: unknown): string {
  const { name, code, cause } = error as { name?: string; code?: string; cause?: { code?: string } };
  return String(cause?.code ?? code ?? name ?? "error").slice(0, 60);
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new TaxError("offline", reason(error));
  }
}

const first = (root: { getElementsByTagNameNS(ns: string, name: string): { item(i: number): unknown } }, name: string) => root.getElementsByTagNameNS("*", name).item(0) as Element | null;

/** Запрос ко входу через кассу магазина. Сертификат налоговой проверяется здесь, поэтому подменить её по дороге нельзя. */
function throughTill(storeId: string, headers: Record<string, string>, body: string): Promise<{ status: number; text: string }> | null {
  const tunnel = openTunnel(storeId);
  if (!tunnel) return null;
  const { hostname } = new URL(LOGIN_URL);
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const fail = (error: unknown) => {
      tunnel.destroy();
      reject(new TaxError("offline", reason(error)));
    };
    tunnel.once("error", fail);
    const req = https.request(
      LOGIN_URL,
      { method: "POST", headers: { ...headers, "content-length": Buffer.byteLength(body), connection: "close" }, createConnection: () => tls.connect({ socket: tunnel, servername: hostname, minVersion: "TLSv1.2", rejectUnauthorized: true }) },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part));
        res.once("error", fail);
        res.once("end", () => {
          tunnel.destroy();
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString("utf8") });
        });
      }
    );
    req.once("error", fail);
    req.end(body);
  });
}

async function askLogin(storeId: string, body: string): Promise<{ status: number; text: string }> {
  const headers = { "content-type": "text/xml;charset=UTF-8", soapaction: '""' };
  const till = throughTill(storeId, headers, body);
  if (till) return till;
  try {
    const res = await send(LOGIN_URL, { method: "POST", headers, body });
    return { status: res.status, text: await res.text().catch(() => "") };
  } catch {
    // отсюда налоговая не видна, а кассы, через которую можно войти, на связи нет
    throw new TaxError("till", "");
  }
}

/** Токен на время работы. Отказ сервера возвращается его же словами. */
export async function taxLogin(storeId: string, { tin, login, password }: { tin: string; login: string; password: string }): Promise<string> {
  const body = `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:def="http://www.taxservice.am/tp3/invoice/definitions"><soapenv:Header/><soapenv:Body><def:LoginWebRequest Tin="${esc(tin)}" Login="${esc(login)}" Password="${esc(password)}"/></soapenv:Body></soapenv:Envelope>`;
  const { status: code, text } = await askLogin(storeId, body);
  let root: ReturnType<DOMParser["parseFromString"]> | null = null;
  try {
    root = new DOMParser({ onError: (level, message) => { if (level !== "warning") throw new Error(message); } }).parseFromString(text, "text/xml");
  } catch {
    // вместо ответа службы пришла страница ошибки
  }
  if (!root || !first(root, "Envelope")) throw new TaxError("offline", `HTTP ${code}`);
  const token = (first(root, "AuthToken")?.textContent ?? "").trim();
  if (token) return token;
  const status = first(root, "Status");
  // отказ во входе приходит в Status, а Fault означает сбой самой службы
  if (!status) throw new TaxError("refused", clean(first(root, "faultstring")?.textContent || `HTTP ${code}`));
  throw new TaxError("rejected", clean(status.getAttribute("Message") || status.textContent || status.getAttribute("Code") || ""));
}

const auth = (token: string) => ({ "content-type": "application/json", accept: "application/json", cookie: `jwt-auth-token=${token.replace(/[^\w.\-=]/g, "")}` });

interface Answer<T> {
  ok?: boolean;
  payload?: T;
  failure?: { code?: string; message?: string } | null;
}

async function answerOf<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => null)) as Answer<T> | null;
  if (!data) throw new TaxError("offline", `HTTP ${res.status}`);
  if (!data.ok || data.failure || data.payload === undefined) throw new TaxError("refused", clean(data.failure?.message || data.failure?.code || `HTTP ${res.status}`));
  return data.payload;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const date = (value: unknown) => (Number.isNaN(Date.parse(text(value))) ? "" : text(value));

/** Полученные счета, новые сверху. `page` с нуля. */
export async function taxList(token: string, tin: string, kind: "active" | "canceled", types: string[], page: number): Promise<TaxListItem[]> {
  const statuses = kind === "active" ? ["ISSUED", "APPROVED"] : ["WAITING_INVALIDATION_ACCEPTANCE", "CANCELLED", "INVALID"];
  const list = (values: string[]) => `[${values.map((value) => `'${value}'`).join(", ")}]`;
  const condition = `(((#buyerTin = '${tin.replace(/\D/g, "")}') and (#status in ${list(statuses)})) and (#type in ${list(types)}))`;
  const res = await send(`${SITE}/api/${LIST}`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ payload: { condition, status: kind === "active" ? "APPROVED" : "CANCELLED", pageLimit: TAX_PAGE, pageOffset: page * TAX_PAGE + 1, sortCol: "issuedAt", sortAsc: false } }),
  });
  // пустой список налоговая отдаёт и как [], и как null
  const rows = (await answerOf<Array<Record<string, unknown>> | null>(res)) ?? [];
  if (!Array.isArray(rows)) throw new TaxError("refused", "invoice-list");
  return rows
    .map((row) => ({
      id: text(row.id), serialNo: text(row.serialNo), status: text(row.status), issuedAt: date(row.issuedAt) || date(row.createdAt), correctionState: text(row.correctionState),
      supplierTin: text(row.supplierTin), supplierName: text(row.supplierName), buyerTin: text(row.buyerTin), buyerName: text(row.buyerName),
      deliveredAt: date(row.deliveredAt), total: Number(row.total ?? row.totalValue ?? 0) || 0,
    }))
    .filter((row) => /^[\w-]{8,64}$/.test(row.id));
}

/** Один счёт в официальном XML. По описанию приходит ссылка, на самом сайте налоговой сразу файл: понимаем оба ответа. */
export async function taxXml(token: string, id: string): Promise<string> {
  const res = await send(`${SITE}/api/${EXPORT}`, { method: "POST", headers: auth(token), body: JSON.stringify({ payload: { ids: [id], sortCol: "issuedAt", sortAsc: false } }) });
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    if (!res.ok) throw new TaxError("offline", `HTTP ${res.status}`);
    return res.text();
  }
  const url = (await answerOf<{ url?: string } | null>(res))?.url;
  const file = URL.canParse(url ?? "", SITE) ? new URL(url ?? "", SITE) : null;
  // токен уходит только на сайт налоговой
  if (file?.origin !== SITE) throw new TaxError("refused", "xml-export");
  const xml = await send(file.href, { headers: auth(token) });
  if (!xml.ok) throw new TaxError("offline", `HTTP ${xml.status}`);
  return xml.text();
}

/** Отвечают ли оба адреса налоговой нашему серверу. Без логина и пароля. */
export async function taxReachable(): Promise<{ login: string; site: string }> {
  const check = async (url: string, init: RequestInit, good: (res: Response) => boolean) => {
    try {
      const res = await send(url, init);
      await res.body?.cancel();
      return good(res) ? "ok" : `HTTP ${res.status}`;
    } catch (error) {
      return error instanceof TaxError ? error.message : "error";
    }
  };
  const [login, site] = await Promise.all([
    check(`${LOGIN_URL}?wsdl`, {}, (res) => res.ok),
    check(`${SITE}/api/${LIST}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: "{}" }, (res) => (res.headers.get("content-type") ?? "").includes("json")),
  ]);
  return { login, site };
}
