import { roundMoney } from "@marketpro/shared";
import { DomainError } from "./domain-error";
import { parseEInvoices, type EInvoice } from "./einvoice-xml";
import { matchEInvoices, type OpenInvoice } from "./einvoices";
import { nowIso } from "./ids";
import { addDays, dayOf } from "./period";
import { rateLimit } from "./rate-limit";
import { seal, unseal } from "./secret-box";
import { shared } from "./shared-state";
import { taxMessage } from "./tax-words";
import { TAX_PAGE, TaxError, taxList, taxLogin, taxXml, type TaxListItem } from "./tax-client";
import { tunnelReady } from "./tax-tunnel";
import { activeTaxAccounts, addTaxInvoice, dropTaxAccount, markTaxAccount, saveTaxAccount, setTaxStatus, taxAccount, taxInvoicesSince, taxStatuses, type TaxAccount } from "./tax-store";

/**
 * Счета поставщиков из e-Invoicing сами попадают в магазин. Программа только читает: на склад счёт принимает человек,
 * подписывает его владелец на сайте налоговой.
 */

const PURPOSE = "tax-account";
/** Счета старше уже приняты или не нужны. */
const LOOK_BACK_DAYS = 60;
const MAX_PAGES = 20;
/** За один проход: остальное загрузит следующий. */
const MAX_NEW = 1000;
/** Отдельный счёт налоговая может не отдать. Если отказывает подряд, дело не в счёте. */
const MAX_REFUSED = 5;
/** Принятые счета видны ещё две недели, потом список остаётся только из непринятых. */
const SHOW_DONE_DAYS = 14;
const EVERY_MS = 2 * 3_600_000;
const CANCELED = new Set(["WAITING_INVALIDATION_ACCEPTANCE", "CANCELLED", "INVALID"]);
/** Товарные счета. Услуги на склад не принимают. */
const TYPES = [["GOODS", "EXCISE"], ["ACC_DOC_GOODS"]];

export interface TaxState {
  connected: boolean;
  tin: string;
  login: string;
  blocked: boolean;
  error: string;
  syncedAt: string | null;
  running: boolean;
  /** Сколько новых счетов загружено за текущий проход. */
  loaded: number;
  /** Касса или программа бухгалтера, через которую можно войти в налоговую, сейчас на связи. */
  till: boolean;
}

const running = shared("tax-running", () => new Map<string, { loaded: number }>());

/** Ошибка для экрана и журнала: вид и слова налоговой. Показывает её экран на своём языке. */
const errorOf = (error: unknown): string => {
  if (error instanceof TaxError) return `${error.kind}:${error.message}`;
  console.error("tax sync failed", (error as Error).message);
  return "refused:";
};

export async function taxState(storeId: string): Promise<TaxState> {
  const account = await taxAccount(storeId);
  const now = running.get(storeId);
  return {
    connected: Boolean(account), tin: account?.tin ?? "", login: account?.login ?? "", blocked: account?.blocked ?? false, error: account?.error ?? "",
    syncedAt: account?.syncedAt ?? null, running: Boolean(now), loaded: now?.loaded ?? 0, till: tunnelReady(storeId),
  };
}

/** Сначала входим, и только принятый налоговой пароль сохраняем. */
export async function connectTax(storeId: string, input: { tin?: unknown; login?: unknown; password?: unknown }): Promise<TaxState> {
  const [tin, login, password] = [String(input.tin ?? "").trim(), String(input.login ?? "").trim(), String(input.password ?? "")];
  if (!/^\d{8}$/.test(tin)) throw new DomainError("supplier_tin", 400, "ՀՎՀՀ-ն պետք է լինի 8 թիվ", "ՀՎՀՀ: ровно 8 цифр");
  if (!login || !password || login.length > 100 || password.length > 200) throw new DomainError("tax_login_required", 400, "Գրեք մուտքանունը և գաղտնաբառը", "Введите логин и пароль");
  // чужой перебор пароля через нас налоговая сочла бы нашим
  rateLimit(`tax-login:${storeId}`, 5, 15 * 60_000);
  let token: string;
  try {
    token = await taxLogin(storeId, { tin, login, password });
  } catch (error) {
    const said = errorOf(error);
    throw new DomainError("tax_login_failed", 400, taxMessage(said, "hy"), taxMessage(said, "ru"));
  }
  const sealed = seal(PURPOSE, password);
  await saveTaxAccount({ storeId, tin, login, password: sealed, blocked: false, error: "", syncedAt: null });
  keepPass(storeId, sealed, token);
  startTaxSync(storeId);
  return taxState(storeId);
}

export async function disconnectTax(storeId: string): Promise<TaxState> {
  await dropTaxAccount(storeId);
  passes.delete(storeId);
  return taxState(storeId);
}

/** «Обновить»: каждая загрузка это вход в налоговую, поэтому не чаще шести за десять минут. */
export function refreshTax(storeId: string): void {
  rateLimit(`tax-refresh:${storeId}`, 6, 10 * 60_000);
  startTaxSync(storeId);
}

/** Загрузка идёт сама по себе: первый раз счетов сотни, ждать их страница не должна. */
export function startTaxSync(storeId: string): void {
  void syncTax(storeId).catch((error: Error) => console.error("tax sync failed", error.message));
}

/** Счёт, который налоговая перечислила, но файл не читается: показываем его без строк, а не молчим. */
const unread = (item: TaxListItem): EInvoice => ({
  number: item.serialNo, date: item.deliveredAt ? dayOf(item.deliveredAt) : null, supplierTin: item.supplierTin, supplierName: item.supplierName,
  buyerTin: item.buyerTin, buyerName: item.buyerName, totalAmd: roundMoney(item.total), lines: [], problem: "unreadable",
});

async function readInvoice(token: string, item: TaxListItem): Promise<EInvoice> {
  const xml = await taxXml(token, item.id);
  let doc: EInvoice | undefined;
  try {
    [doc] = parseEInvoices(xml);
  } catch {
    return unread(item);
  }
  if (!doc) return unread(item);
  // «ճշգրտող» исправляет прошлый счёт: приход по нему меняют руками
  return { ...doc, number: doc.number || item.serialNo, problem: item.correctionState === "CORRECTOR" ? "correction" : doc.problem === "canceled" ? null : doc.problem };
}

/** Пропуск, который налоговая даёт после входа. Пока он действует, входить заново и держать кассу включённой не нужно. */
const passes = shared("tax-passes", () => new Map<string, { sealed: string; token: string; until: number }>());
const PASS_MAX_MS = 12 * 3_600_000;

function keepPass(storeId: string, sealed: string, token: string): void {
  let until = 0;
  try {
    until = Number(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()).exp) * 1000 || 0;
  } catch {
    // срок не написан: при следующей загрузке войдём заново
  }
  passes.set(storeId, { sealed, token, until: Math.min(until, Date.now() + PASS_MAX_MS) });
}

function passOf(account: TaxAccount): string | null {
  const pass = passes.get(account.storeId);
  return pass && pass.sealed === account.password && pass.until > Date.now() + 60_000 ? pass.token : null;
}

/** Загружает то, чего ещё нет, и возвращает, сколько счетов налоговая не отдала. */
async function loadInvoices({ storeId, tin }: TaxAccount, token: string, progress: { loaded: number }): Promise<number> {
  const known = await taxStatuses(storeId);
  const since = addDays(dayOf(Date.now()), -LOOK_BACK_DAYS);
  let refused = 0;
  let skipped = 0;
  const old = (item: TaxListItem) => Boolean(item.issuedAt) && dayOf(item.issuedAt) < since;
  for (const types of TYPES) {
    for (const kind of ["active", "canceled"] as const) {
      for (let page = 0; page < MAX_PAGES; page++) {
        const items = await taxList(token, tin, kind, types, page);
        for (const item of items) {
          if (known.has(item.id)) {
            if (known.get(item.id) !== item.status) await setTaxStatus(storeId, item.id, item.status);
            continue;
          }
          // отменённый счёт, которого мы не видели, никому не нужен
          if (kind === "canceled" || old(item) || progress.loaded >= MAX_NEW) continue;
          let doc: EInvoice;
          try {
            doc = await readInvoice(token, item);
            refused = 0;
          } catch (error) {
            refused += 1;
            if (!(error instanceof TaxError) || error.kind !== "refused" || refused >= MAX_REFUSED) throw error;
            skipped += 1;
            continue;
          }
          await addTaxInvoice(storeId, { taxId: item.id, status: item.status, day: doc.date ?? dayOf(item.issuedAt || Date.now()), doc });
          known.set(item.id, item.status);
          progress.loaded += 1;
        }
        if (items.length < TAX_PAGE || items.every(old)) break;
      }
    }
  }
  return skipped;
}

export async function syncTax(storeId: string): Promise<{ loaded: number }> {
  if (running.has(storeId)) return { loaded: 0 };
  const progress = { loaded: 0 };
  running.set(storeId, progress);
  let account: TaxAccount | null = null;
  let entered = false;
  try {
    account = await taxAccount(storeId);
    if (!account || account.blocked) return progress;
    const password = unseal(PURPOSE, account.password);
    if (password === null) {
      await markTaxAccount(account, { blocked: true, error: "secret:" });
      return progress;
    }
    const { tin, login, password: sealed } = account;
    const enter = async () => {
      const token = await taxLogin(storeId, { tin, login, password });
      entered = true;
      keepPass(storeId, sealed, token);
      return token;
    };
    const kept = passOf(account);
    let skipped: number;
    try {
      skipped = await loadInvoices(account, kept ?? (await enter()), progress);
    } catch (error) {
      // пропуск могли отозвать раньше срока: входим заново, но один раз
      if (!kept || !(error instanceof TaxError) || error.kind !== "refused") throw error;
      passes.delete(storeId);
      skipped = await loadInvoices(account, await enter(), progress);
    }
    await markTaxAccount(account, { error: skipped ? `skipped:${skipped}` : "", syncedAt: nowIso() });
    return progress;
  } catch (error) {
    // пароль больше не принимают: повторять его каждые два часа значит заблокировать вход владельцу
    // непонятный отказ на входе прощаем один раз: за ним может стоять тот же неверный пароль
    if (account) {
      const said = errorOf(error);
      const wrong = error instanceof TaxError && (error.kind === "rejected" || (error.kind === "refused" && !entered && account.error === said));
      await markTaxAccount(account, { error: said, blocked: wrong });
    }
    return progress;
  } finally {
    running.delete(storeId);
  }
}

/** Счета для приёмки: непринятые за два месяца и недавно принятые. */
export async function taxInbox(storeId: string): Promise<OpenInvoice[]> {
  const today = dayOf(Date.now());
  const rows = await taxInvoicesSince(storeId, addDays(today, -LOOK_BACK_DAYS));
  const invoices = await matchEInvoices(storeId, rows.map(({ status, doc }) => (CANCELED.has(status) ? { ...doc, problem: "canceled" as const } : doc)));
  const recent = addDays(today, -SHOW_DONE_DAYS);
  // принятый, а потом аннулированный счёт показываем все два месяца: товар и долг по нему уже в магазине
  const shown = invoices.filter((invoice) => !invoice.problem || (invoice.problem === "canceled" && invoice.receivedAt) || (invoice.date ?? today) >= recent);
  // сверху то, что ждёт приёмки
  return [...shown.filter((invoice) => !invoice.problem), ...shown.filter((invoice) => invoice.problem)];
}

/** Раз в час смотрим, кому пора: каждый магазин обновляется раз в два часа, ночью налоговую не трогаем. */
export async function runTaxCycle(now = Date.now()): Promise<number> {
  const hour = new Date(now + 4 * 3_600_000).getUTCHours();
  if (hour < 8 || hour >= 23) return 0;
  let done = 0;
  for (const account of await activeTaxAccounts()) {
    if (account.syncedAt && now - Date.parse(account.syncedAt) < EVERY_MS - 60_000) continue;
    await syncTax(account.storeId);
    done += 1;
  }
  return done;
}

export function startTaxSchedule(): void {
  const scope = globalThis as { __mpTax?: boolean };
  if (scope.__mpTax) return;
  scope.__mpTax = true;
  const tick = () => void runTaxCycle().catch((error: Error) => console.error("tax cycle failed", error.message));
  setTimeout(tick, 90_000).unref();
  setInterval(tick, 3_600_000).unref();
}
