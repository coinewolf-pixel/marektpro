"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AMD_BANKNOTES,
  addBanknote,
  attachScanner,
  applyDiscounts,
  applyTenderKey,
  calculateCashTender,
  cardByCode,
  cartStockNote,
  cashDueForPayment,
  discountBanned,
  discountName,
  promoOverCard,
  effectiveTenderedAmd,
  filterQuickTileProducts,
  findTyped,
  formatAmdAmount,
  isInternalBarcode,
  isMeasured,
  isManualDiscount,
  isMixedSplit,
  lineMoney,
  matchProductByBarcode,
  missingMarks,
  needsEmark,
  NO_DISCOUNTS,
  placeMark,
  plainBarcode,
  qtyForAmount,
  trimMarks,
  parseTenderInput,
  roundMoney,
  searchGoods,
  sumMoney,
  tillCodeOf,
  type CustomerCard,
  type Discounts,
  type Role,
  type ScanTarget,
  type StockAlert,
  tillName,
} from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { DownloadTill } from "@/components/DownloadTill";
import { LowStock, stockLeft } from "@/components/LowStock";
import { CodeList } from "@/components/CodeList";
import { CustomerPicker } from "@/components/CustomerPicker";
import { SumField, Weigh } from "@/components/Weigh";
import { unitLabel } from "@/lib/units";
import { CameraButton, CameraScan, isTouch } from "@/components/CameraScan";
import { Icon, type IconName } from "@/components/Icon";
import { branchQuery, readStoredBranch } from "@/components/BranchFilter";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { CloudI18nKey } from "@/lib/i18n";

interface Product {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  salePriceAmd: number;
  unit: string;
  barcodes: string[];
  weightPlu?: string | null;
  tillCode?: string | null;
  adgCode: string;
  brand?: string;
  dep: number;
  stockQty: number;
  isQuickTile?: boolean;
}

interface Line {
  productId: string;
  qty: number;
  discountPct: number;
  discountBy?: string;
  /** Оптовая цена строки: считает applyDiscounts. */
  wholesaleAmd?: number;
  /** Карта покупателя отложенного чека. */
  cardId?: string;
  marks?: string[];
}

interface Till {
  terminalId: string;
  branchId: string;
  name: string;
  shiftOpen: boolean;
  hdmConfigured: boolean;
}

type Method = "cash" | "card" | "mixed";

type Sale =
  | { step: "sending"; method: Method }
  | { step: "printing"; method: Method }
  | { step: "done"; rseq: number | null; fiscal: string | null; total: number; change: number }
  | { step: "failed"; message: string }
  | { step: "unknown"; jobId: string; method: Method; change: number };

const NUMPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"] as const;
const METHODS: Array<{ id: Method; key: CloudI18nKey; icon: IconName }> = [
  { id: "cash", key: "pos.payCash", icon: "cash" },
  { id: "card", key: "pos.payCard", icon: "card" },
  { id: "mixed", key: "pos.payMixed", icon: "mixed" },
];
const KNOWN_ERRORS = ["till_offline", "SHIFT_CLOSED", "HDM_NOT_CONFIGURED", "PRODUCT_NOT_SYNCED", "MISSING_ATG", "MIXED_SPLIT", "EMARK_SOLD", "EMARK_REJECTED", "TOTAL_CHANGED", "DISCOUNT_TOBACCO", "DISCOUNT_LIMIT"] as const;
const TILL_KEY = "mp_pos_till";

function stored(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export default function PosPage() {
  const { t, locale } = useLocale();
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [alerts, setAlerts] = useState<Record<string, StockAlert>>({});
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [slot, setSlot] = useState(1);
  const [queues, setQueues] = useState<Record<number, Line[]>>({});
  const [typed, setLines] = useState<Line[]>([]);
  const [discounts, setDiscounts] = useState<Discounts>(NO_DISCOUNTS);
  const [role, setRole] = useState<Role | null>(null);
  const [customer, setCustomer] = useState<CustomerCard | null>(null);
  const [picking, setPicking] = useState(false);
  const [tills, setTills] = useState<Till[] | null>(null);
  const [tillId, setTillId] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [tenderInput, setTenderInput] = useState("");
  const [notice, setNotice] = useState("");
  const [camera, setCamera] = useState(false);
  /** Ответ на скан камерой: что добавлено в чек. */
  const [lastScan, setLastScan] = useState("");
  const [sale, setSale] = useState<Sale | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  /** Нажали «Оплатить», а коды маркировки считаны не у всех упаковок. */
  const [marksAsked, setMarksAsked] = useState(false);
  /** Весовой товар, у которого ещё не вписан вес или сумма. */
  const [weighing, setWeighing] = useState<Product | null>(null);
  const [codesOpen, setCodesOpen] = useState(false);
  const busy = sale?.step === "sending" || sale?.step === "printing";

  const till = tills?.find((row) => row.terminalId === tillId) ?? tills?.[0] ?? null;
  const branchId = till?.branchId ?? "";

  const loadTills = useCallback(async () => {
    const res = await fetch("/api/pos?tills=1");
    if (!res.ok) return;
    setTills(((await res.json()) as { tills: Till[] }).tills);
  }, []);

  useEffect(() => {
    setTillId(stored(TILL_KEY));
    void loadTills();
  }, [loadTills]);
  useAutoRefresh(loadTills, 5_000);

  const loadCatalog = useCallback(async () => {
    const res = await fetch(`/api/pos${branchQuery(branchId || readStoredBranch())}`);
    if (!res.ok) return;
    const data = (await res.json()) as { products: Product[]; alerts: Record<string, StockAlert>; queues: Array<{ slot: number; items: Line[] }>; discounts: Discounts; role: Role };
    setProducts(data.products);
    setDiscounts(data.discounts);
    setRole(data.role);
    setAlerts(data.alerts);
    setQueues(Object.fromEntries(data.queues.map((q) => [q.slot, q.items])));
    setLoaded(true);
  }, [branchId]);

  useEffect(() => {
    if (tills === null) return;
    void loadCatalog();
  }, [loadCatalog, tills === null]);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  // скидки по правилам и карте считаются при каждом показе: вечерняя включится сама, даже если чек уже открыт
  const lines = applyDiscounts(typed, { discounts, card: customer, goods: (id) => byId.get(id), now: Date.now() });
  const cart = lines.flatMap((line) => {
    const product = byId.get(line.productId);
    if (!product) return [];
    const price = line.wholesaleAmd ?? product.salePriceAmd;
    return [{ line, product, price, total: lineMoney(line.qty, price, line.discountPct).totalAmd }];
  });
  const total = sumMoney(cart.map((row) => row.total));
  const waitsMarks = (line: Line, adgCode: string) => needsEmark({ adgCode, marked: Boolean(line.marks) });
  const unmarked = cart.filter(({ line, product }) => waitsMarks(line, product.adgCode) && missingMarks(line) > 0);
  const tendered = parseTenderInput(tenderInput);
  // в смешанной оплате введённая сумма и есть наличная часть, остальное идёт на карту
  const cashDue = cashDueForPayment(method, total, tendered);
  const cardDue = roundMoney(total - cashDue);
  const mixedReady = isMixedSplit(total, tendered);
  const tender = calculateCashTender(cashDue, tendered);
  const needsCash = method !== "card";
  const paid = method === "card" || (method === "mixed" ? mixedReady : tender.status !== "short");
  const name = (p: Product) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;

  const lowRows = Object.entries(alerts).flatMap(([id, alert]) => {
    const product = byId.get(id);
    return product ? [{ id, name: name(product), note: stockLeft(t, product, alert), out: alert.level === "out" }] : [];
  });

  const maxDiscount = role === "cashier" ? Math.min(99, discounts.cashierMax) : 99;
  const saved = sumMoney(cart.map((row) => roundMoney(row.line.qty * row.price) - row.total));
  const needle = query.trim().toLowerCase();
  const quick = filterQuickTileProducts(products);
  const shown = needle
    ? searchGoods(needle, products).slice(0, 60)
    : quick.length > 0
      ? quick
      : products.slice(0, 60);

  function add(product: Product, qty = 1, mark?: string) {
    setNotice("");
    if (mark) {
      return setLines((prev) => {
        const place = placeMark(prev, product.id, mark);
        if (place === "duplicate") return prev;
        if (place === "new") return [...prev, { productId: product.id, qty: 1, discountPct: 0, marks: [mark] }];
        return prev.map((l, i) => (i === place.index ? { ...l, qty: place.grow ? l.qty + 1 : l.qty, marks: [...(l.marks ?? []), mark] } : l));
      });
    }
    setLines((prev) =>
      prev.some((l) => l.productId === product.id)
        ? prev.map((l) => (l.productId === product.id ? { ...l, qty: Number((l.qty + qty).toFixed(3)) } : l))
        : [...prev, { productId: product.id, qty, discountPct: 0 }],
    );
  }

  /** Товар выбрали пальцем, по названию или по коду: весовому сначала нужен вес или сумма. */
  function choose(product: Product) {
    if (isMeasured(product.unit)) setWeighing(product);
    else add(product);
  }

  function change(productId: string, patch: Partial<Line>) {
    setLines((prev) =>
      prev.map((l) => {
        if (l.productId !== productId) return l;
        const next = { ...l, ...patch };
        // пустой список остаётся: товар уже продаётся с кодами, и касса их ждёт
        return next.marks ? { ...next, marks: trimMarks(next.marks, next.qty) ?? [] } : next;
      }),
    );
  }

  /** Пустое поле возвращает скидку по правилам. */
  function typeDiscount(productId: string, value: number) {
    const discountPct = Math.min(maxDiscount, Math.max(0, value));
    change(productId, discountPct > 0 ? { discountPct, discountBy: "manual" } : { discountPct: 0, discountBy: undefined });
  }

  function step(line: Line, unit: string, sign: 1 | -1) {
    const next = Number((line.qty + sign * (isMeasured(unit) ? 0.1 : 1)).toFixed(3));
    if (next <= 0) setLines((prev) => prev.filter((l) => l.productId !== line.productId));
    else change(line.productId, { qty: next });
  }

  function onScan(value = query.trim()) {
    if (!value) return;
    setLastScan("");
    setCodesOpen(false);
    const match = matchProductByBarcode(value, products);
    const typed = value === query.trim();
    const found = match ? [match.product] : findTyped(plainBarcode(value), products);
    // подошло несколько: выбирает кассир, они уже показаны под чеком
    if (found.length > 1) return setQuery(plainBarcode(value));
    const product = found[0];
    const card = product ? undefined : cardByCode(discounts.customers, value);
    if (card) {
      setQuery("");
      return pickCustomer(card);
    }
    if (!product) {
      setNotice(/^\d{1,5}$/.test(value) ? t("codes.missing").replace("{code}", value) : `${t("pos.notFound")} ${plainBarcode(value)}`);
      if (!typed) setQuery("");
      return;
    }
    if (match?.mark && lines.some((l) => l.marks?.includes(match.mark!))) {
      setQuery("");
      return setNotice(`${t("pos.markInCart")} ${name(product)}`);
    }
    setQuery("");
    setLastScan(`${name(product)} · ${money(product.salePriceAmd)}`);
    // свой штрихкод магазина на весовом товаре веса не содержит
    if (!match || (isInternalBarcode(plainBarcode(value)) && !match.isWeight)) return choose(product);
    add(product, match.qty, match.mark);
  }

  function pickCustomer(card: CustomerCard | null) {
    setCustomer(card);
    setPicking(false);
    setNotice("");
    if (card) setLastScan(`${card.name} · ${card.wholesale ? t("wh.tag") : `${card.pct} %`}`);
  }

  async function issueCard(input: { name: string; phone: string; code: string }): Promise<CustomerCard | string> {
    const res = await fetch("/api/pos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "card", ...input }) }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { card?: CustomerCard; messageHy?: string; messageRu?: string } | null;
    if (!data?.card) return (locale === "hy" ? data?.messageHy : data?.messageRu) || t(res ? "common.error" : "error.network");
    setDiscounts((now) => ({ ...now, customers: [...now.customers, data.card!] }));
    return data.card;
  }

  /** Карта хранится в строках отложенного чека и возвращается вместе с ним. */
  const withCard = (items: Line[]): Line[] => items.map(({ cardId: _old, ...line }) => (customer ? { ...line, cardId: customer.id } : line));

  async function saveQueue(target: number, items: Line[]) {
    await fetch("/api/pos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "queue", slot: target, lines: items, branchId: branchId || undefined }),
    }).catch(() => undefined);
  }

  function switchSlot(next: number) {
    if (next === slot) return;
    const held = withCard(lines);
    void saveQueue(slot, held);
    setQueues((prev) => ({ ...prev, [slot]: held }));
    const items = queues[next] ?? [];
    setLines(items);
    setCustomer(discounts.customers.find((c) => c.id === items.find((line) => line.cardId)?.cardId) ?? null);
    setSlot(next);
    if (!isTouch()) searchRef.current?.focus();
  }

  function hold() {
    if (lines.length === 0) return;
    const free = Array.from({ length: 9 }, (_, i) => i + 1).find((n) => n !== slot && !(queues[n]?.length ?? 0));
    if (!free) return;
    const from = slot;
    switchSlot(free);
    setNotice(`${t("pos.held")} ${from}`);
  }

  function errorText(code: string): string {
    if (/response code 188\b/.test(code) && !/cash=0 /.test(code)) return t("pos.err.cash188");
    // ՀԴՄ не ответил вовремя: чек мог выйти, сразу повторять опасно
    if (/HDM_NOT_PRINTED/.test(code)) return t("pos.err.notPrinted");
    if (/HDM_UNCONFIRMED|timeout|closed|ECONNRESET/i.test(code)) return t("pos.unknownHelp");
    const known = KNOWN_ERRORS.find((k) => code.includes(k));
    return known ? t(`pos.err.${known}` as CloudI18nKey) : code.slice(0, 220);
  }

  /** Ждём ответ кассы. Карта может занять пару минут, поэтому спрашиваем, пока облако не закроет задание. */
  async function follow(jobId: string, saleMethod: Method, changeAmd: number) {
    for (;;) {
      let job: { status: string; result: { totalAmd?: number; rseq?: number; fiscal?: string } | null; error: string | null } | null = null;
      try {
        const res = await fetch(`/api/pos/job?id=${encodeURIComponent(jobId)}`);
        if (res.ok) job = await res.json();
      } catch {
        // обрыв связи у браузера: чек печатается без нас, спросим ещё раз
      }
      if (job?.status === "done") {
        setSale({
          step: "done",
          rseq: job.result?.rseq ?? null,
          fiscal: job.result?.fiscal ?? null,
          total: job.result?.totalAmd ?? 0,
          change: changeAmd,
        });
        setLines([]);
        setCustomer(null);
        setTenderInput("");
        setMethod("cash");
        setSheetOpen(false);
        setQueues((prev) => ({ ...prev, [slot]: [] }));
        void saveQueue(slot, []).then(loadCatalog);
        return;
      }
      if (job?.status === "failed" || job?.status === "expired") {
        setSale({ step: "failed", message: job.status === "expired" ? t("pos.err.expired") : errorText(job.error ?? "") });
        return;
      }
      if (job?.status === "unknown") {
        setSale({ step: "unknown", jobId, method: saleMethod, change: changeAmd });
        return;
      }
      if (job?.status === "claimed") setSale({ step: "printing", method: saleMethod });
      await new Promise((resolve) => window.setTimeout(resolve, 600));
    }
  }

  async function pay(withoutMarks = false) {
    if (busy || cart.length === 0 || !till) return;
    if (unmarked.length > 0 && !withoutMarks) {
      setMarksAsked(true);
      setSheetOpen(false);
      return;
    }
    setMarksAsked(false);
    if (!paid) {
      setSheetOpen(true);
      return;
    }
    const given = needsCash ? effectiveTenderedAmd(tendered, cashDue) : 0;
    const changeAmd = needsCash ? calculateCashTender(cashDue, given).changeAmd : 0;
    setSale({ step: "sending", method });
    try {
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "sale",
          lines,
          customerId: customer?.id ?? null,
          totalAmd: total,
          paymentMethod: method,
          cashAmd: cashDue,
          terminalId: till.terminalId,
          branchId: till.branchId,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const data = (await res.json()) as { jobId?: string; error?: string };
      if (!res.ok || !data.jobId) {
        setSale({ step: "failed", message: errorText(data.error ?? t("common.error")) });
        void loadTills();
        if (data.error === "TOTAL_CHANGED") void loadCatalog();
        return;
      }
      await follow(data.jobId, method, changeAmd);
    } catch {
      setSale({ step: "failed", message: t("error.network") });
    }
  }

  async function openShift() {
    if (!till) return;
    setOpening(true);
    try {
      await fetch("/api/pos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "openShift", openingCashAmd: 0, terminalId: till.terminalId, branchId: till.branchId }),
      });
      for (let i = 0; i < 12; i++) {
        await new Promise((resolve) => window.setTimeout(resolve, 700));
        const res = await fetch("/api/pos?tills=1");
        const next = ((await res.json()) as { tills: Till[] }).tills;
        setTills(next);
        if (next.find((row) => row.terminalId === till.terminalId)?.shiftOpen) break;
      }
    } finally {
      setOpening(false);
    }
  }

  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (picking) return void (event.key === "Escape" && setPicking(false));
    if (weighing) return void (event.key === "Escape" && setWeighing(null));
    if (codesOpen) return void (event.key === "Escape" && setCodesOpen(false));
    if (event.key === "F2") {
      event.preventDefault();
      void pay();
    } else if (event.key === "F4") {
      event.preventDefault();
      hold();
    } else if (event.key === "Escape" && !busy) {
      setSale(null);
      setSheetOpen(false);
    }
  };
  useEffect(() => {
    const onKey = (event: Event) => keys.current(event as unknown as KeyboardEvent);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // добавленный товар всегда на виду, даже когда чек длиннее экрана
  const cartRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (cartRef.current) cartRef.current.scrollTop = cartRef.current.scrollHeight;
  }, [lines.length]);

  const scanner = useRef({ onScan, busy });
  scanner.current = { onScan, busy };
  useEffect(
    () => attachScanner(window as unknown as ScanTarget, (code) => scanner.current.onScan(code), () => scanner.current.busy),
    [],
  );

  const offline = tills !== null && !till;
  const canPay = Boolean(till?.shiftOpen) && cart.length > 0 && !busy && paid;

  const status = offline ? (
    <div className="till-offline">
      <strong>
        <Icon name="alert" /> {t("pos.tillOffline")}
      </strong>
      <p>{t("pos.tillOfflineHelp")}</p>
      <DownloadTill className="btn btn-ghost" />
    </div>
  ) : till ? (
    <div className="till-status">
      <i className={till.shiftOpen ? "dot ok" : "dot warn"} />
      {tills && tills.length > 1 ? (
        <select
          aria-label={t("pos.tillPick")}
          value={till.terminalId}
          onChange={(e: any) => {
            const next = (e.target as HTMLSelectElement).value;
            setTillId(next);
            try {
              window.localStorage.setItem(TILL_KEY, next);
            } catch {
              // выбор кассы просто не запомнится
            }
          }}
        >
          {tills.map((row) => (
            <option key={row.terminalId} value={row.terminalId}>
              {row.name}
            </option>
          ))}
        </select>
      ) : (
        <span>{till.shiftOpen ? `${t("pos.tillOnline")} · ${tillName(till.name, locale)}` : t("pos.shiftClosed")}</span>
      )}
      {!till.shiftOpen ? (
        <button type="button" className="btn btn-primary btn-sm" disabled={opening} onClick={() => void openShift()}>
          {opening ? t("common.loading") : t("pos.openShift")}
        </button>
      ) : null}
    </div>
  ) : null;

  return (
    <div className="till">
      <section className="till-main">
        {offline || (till && !till.shiftOpen) ? <div className="only-mobile till-top">{status}</div> : null}
        {camera ? <CameraScan message={notice || lastScan} paused={busy} onScan={onScan} onClose={() => setCamera(false)} /> : null}
        <div className="till-bar">
          <label className="search-box">
            <Icon name="search" />
            <input
              ref={searchRef}
              id="barcode-input"
              autoComplete="off"
              placeholder={t("pos.searchHint")}
              aria-label={t("pos.searchHint")}
              value={query}
              onChange={(e: any) => {
                setQuery((e.target as HTMLInputElement).value);
                setNotice("");
              }}
              onKeyDown={(e: any) => {
                if (e.key === "Enter") onScan();
              }}
            />
            {query ? (
              <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={() => setQuery("")}>
                <Icon name="close" size={18} />
              </button>
            ) : null}
            <CameraButton active={camera} onClick={() => setCamera(!camera)} />
          </label>
          <button type="button" className="codes-btn" onClick={() => setCodesOpen(true)}>
            <Icon name="list" /> {t("codes.title")}
          </button>
          <div className="till-slots" role="group" aria-label={t("pos.queue")}>
            {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                className={slot === n ? "active" : (queues[n]?.length ?? 0) > 0 ? "held" : ""}
                aria-pressed={slot === n}
                onClick={() => switchSlot(n)}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        {notice && !camera ? <p className="banner">{notice}</p> : null}
        {marksAsked && unmarked.length > 0 ? (
          <div className="banner warn marks-ask" role="alert">
            <b>{t("pos.marksMissing")}</b>
            {unmarked.map(({ line, product }) => (
              <span key={product.id}>
                {name(product)}: {line.marks?.length ?? 0}/{Math.ceil(line.qty)}
              </span>
            ))}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void pay(true)}>
              {t("pos.sellWithoutMarks")}
            </button>
          </div>
        ) : null}

        <div className="till-cart" ref={cartRef}>
          {cart.length === 0 ? (
            <div className="empty">
              <Icon name="pos" size={34} />
              <p>{t("pos.empty")}</p>
            </div>
          ) : (
            cart.map(({ line, product, price, total: sum }) => {
              const low = cartStockNote({ stockQty: product.stockQty, qty: line.qty, alert: alerts[product.id] });
              return (
                <div className={maxDiscount > 0 || isManualDiscount(line) ? "cart-row" : "cart-row fixed-price"} key={product.id}>
                  <div className="cart-name">
                    <b>{name(product)}</b>
                    <span>
                      {line.wholesaleAmd === undefined ? null : <s>{money(product.salePriceAmd)}</s>} {money(price)} / {unitLabel(product.unit, t)}
                    </span>
                    {line.wholesaleAmd === undefined ? null : <em className="auto-discount">{t("wh.tag")}</em>}
                    {line.discountBy === "card" || discountName(line.discountBy, discounts.rules) ? (
                      <em className="auto-discount">−{line.discountPct} % {line.discountBy === "card" ? t("disc.byCard") : [discountName(line.discountBy, discounts.rules), promoOverCard(line, customer) ? t("disc.cardOff") : null].filter(Boolean).join(", ")}</em>
                    ) : null}
                    {low ? <em className={`low ${low.level}`}>{stockLeft(t, product, low)}</em> : null}
                    {waitsMarks(line, product.adgCode) ? (
                      <button
                        type="button"
                        className={missingMarks(line) > 0 ? "marks-chip warn" : "marks-chip"}
                        disabled={!line.marks?.length}
                        title={t("pos.marksClear")}
                        onClick={() => change(product.id, { marks: line.marks?.slice(0, -1) })}
                      >
                        {t("pos.marks")} {line.marks?.length ?? 0}/{Math.ceil(line.qty)}
                        {line.marks?.length ? <Icon name="close" size={14} /> : null}
                      </button>
                    ) : null}
                  </div>
                  <div className="stepper">
                    <button type="button" aria-label="−" onClick={() => step(line, product.unit, -1)}>
                      <Icon name="minus" size={18} />
                    </button>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0.001"
                      step={isMeasured(product.unit) ? "0.001" : "1"}
                      aria-label={t("pos.qty")}
                      value={line.qty}
                      onChange={(e: any) => change(product.id, { qty: Math.max(0, Number((e.target as HTMLInputElement).value) || 0) })}
                    />
                    <button type="button" aria-label="+" onClick={() => step(line, product.unit, 1)}>
                      <Icon name="plus" size={18} />
                    </button>
                  </div>
                  {maxDiscount > 0 || isManualDiscount(line) ? <label className="cart-discount">
                    <span>{t("pos.discount")}</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max={maxDiscount}
                      disabled={discountBanned(product.adgCode)}
                      title={discountBanned(product.adgCode) ? t("disc.tobacco") : undefined}
                      value={isManualDiscount(line) ? line.discountPct : ""}
                      placeholder={String(line.discountPct || 0)}
                      onChange={(e: any) =>
                        typeDiscount(product.id, Number((e.target as HTMLInputElement).value) || 0)
                      }
                    />
                  </label> : null}
                  {isMeasured(product.unit) && price > 0 ? (
                    <SumField value={sum} onCommit={(amount) => change(product.id, { qty: qtyForAmount(amount, price, line.discountPct) })} />
                  ) : (
                    <strong className="cart-sum">{money(sum)}</strong>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t("products.delete")}
                    onClick={() => setLines((prev) => prev.filter((l) => l.productId !== product.id))}
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="till-goods">
          <div className="goods-head">
            <h2>{needle ? t(shown.length > 1 ? "pos.foundMany" : "common.search") : quick.length > 0 ? t("pos.quickTiles") : t("pos.allGoods")}</h2>
            <LowStock rows={lowRows} />
          </div>
          <div className="goods-grid">
            {shown.map((product) => (
              <button key={product.id} type="button" className="good" onClick={() => choose(product)}>
                {tillCodeOf(product) ? <i className="good-code">{tillCodeOf(product)}</i> : null}
                <b>{name(product)}</b>
                <span>{money(product.salePriceAmd)}</span>
                {alerts[product.id] ? <em className={`low ${alerts[product.id]!.level}`}>{stockLeft(t, product, alerts[product.id]!)}</em> : null}
              </button>
            ))}
          </div>
          {loaded && shown.length === 0 ? <p className="muted">{needle ? t("pos.notFound") : t("products.empty")}</p> : null}
        </div>
      </section>

      {sheetOpen ? <div className="sheet-back only-mobile" onClick={() => setSheetOpen(false)} /> : null}
      <aside className={sheetOpen ? "till-pay open" : "till-pay"}>
        {status}

        {customer ? (
          <div className="till-customer on">
            <Icon name="card" />
            <span>
              <b>{customer.name}</b>
              {customer.wholesale ? t("wh.tag") : `${customer.pct} %`}
            </span>
            <button type="button" className="icon-btn" aria-label={t("disc.removeCard")} title={t("disc.removeCard")} onClick={() => pickCustomer(null)}><Icon name="close" size={18} /></button>
          </div>
        ) : discounts.customers.length > 0 || discounts.newCardPct > 0 ? (
          <button type="button" className="till-customer" onClick={() => setPicking(true)}>
            <Icon name="card" /> {t("disc.card")}
          </button>
        ) : null}
        {saved > 0 ? <p className="till-saved">{t("disc.saved")} <b>{money(saved)}</b></p> : null}
        <div className="till-total">
          <span>{t("pos.total")}</span>
          <strong>{money(total)}</strong>
        </div>

        {offline ? null : (
          <div className="methods" role="group">
            {METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                className={method === m.id ? "active" : ""}
                aria-pressed={method === m.id}
                onClick={() => {
                  // введённая сумма у наличных и у смешанной оплаты значит разное
                  if (m.id !== method) setTenderInput("");
                  setMethod(m.id);
                }}
              >
                <Icon name={m.icon} size={22} />
                {t(m.key)}
              </button>
            ))}
          </div>
        )}

        {!offline && needsCash ? (
          <>
            <div className="tender">
              <label className="money-field">
                <span>{t(method === "mixed" ? "pos.byCash" : "pos.tendered")}</span>
                <input
                  id="tendered-input"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={method === "cash" && total > 0 ? formatAmdAmount(total) : "0"}
                  value={tenderInput}
                  onChange={(e: any) =>
                    setTenderInput(
                      String((e.target as HTMLInputElement).value)
                        .replace(/\D/g, "")
                        .slice(0, 9),
                    )
                  }
                />
              </label>
              {method === "mixed" ? (
                <div className={`change ${mixedReady ? "ok" : ""}`} aria-live="polite">
                  <span>{t("pos.byCard")}</span>
                  <strong>{money(cardDue)}</strong>
                </div>
              ) : (
                <div className={`change ${tender.status === "short" ? "short" : tender.status === "change" ? "ok" : ""}`} aria-live="polite">
                  <span>{tender.status === "short" ? t("pos.remaining") : t("pos.changeLive")}</span>
                  <strong>{money(tender.status === "short" ? tender.remainingAmd : tender.changeAmd)}</strong>
                </div>
              )}
            </div>
            {method === "mixed" && total > 0 && !mixedReady ? <p className="hint mixed-hint">{t("pos.err.MIXED_SPLIT")}</p> : null}
            <div className="notes">
              {AMD_BANKNOTES.map((n) => (
                <button key={n} type="button" onClick={() => setTenderInput(String(addBanknote(tendered, n)))}>
                  +{formatAmdAmount(n)}
                </button>
              ))}
            </div>
            <div className="numpad">
              {NUMPAD_KEYS.map((key) => (
                <button key={key} type="button" onClick={() => setTenderInput((prev) => applyTenderKey(prev, key))}>
                  {key}
                </button>
              ))}
            </div>
          </>
        ) : null}

        <div className="till-go">
          <button type="button" className="btn-pay" disabled={!canPay} onClick={() => void pay()}>
            {t("pos.pay")} {total > 0 ? money(total) : ""}
          </button>
          <button
            type="button"
            className="icon-btn"
            title={`${t("pos.hold")} · F4`}
            aria-label={t("pos.hold")}
            disabled={lines.length === 0}
            onClick={hold}
          >
            <Icon name="pause" />
          </button>
        </div>
        <p className="muted hotkeys">{t("pos.hotkeys")}</p>
      </aside>

      <div className="till-dock">
        <div>
          <span>
            {t("pos.items")}: {cart.length}
          </span>
          <strong>{money(total)}</strong>
        </div>
        <button type="button" className="btn-pay" disabled={cart.length === 0} onClick={() => setSheetOpen(true)}>
          {t("pos.pay")}
        </button>
      </div>

      {picking ? <CustomerPicker customers={discounts.customers} newCardPct={discounts.newCardPct} issue={issueCard} onPick={pickCustomer} onClose={() => setPicking(false)} /> : null}
      {codesOpen ? (
        <CodeList
          products={products}
          onPick={(product) => {
            setCodesOpen(false);
            setQuery("");
            choose(product);
          }}
          onClose={() => setCodesOpen(false)}
        />
      ) : null}

      {weighing ? (
        <Weigh
          key={weighing.id}
          product={weighing}
          name={name(weighing)}
          onAdd={(qty) => {
            add(weighing, qty);
            setWeighing(null);
            if (!isTouch()) searchRef.current?.focus();
          }}
          onClose={() => setWeighing(null)}
        />
      ) : null}

      {sale ? (
        <div className="modal-back" role="dialog" aria-modal="true" aria-live="assertive">
          <div className={`sale-card ${sale.step}`}>
            {sale.step === "sending" || sale.step === "printing" ? (
              <>
                <div className="sale-icon spin">
                  <Icon name={sale.method === "cash" ? "printer" : "card"} size={40} />
                </div>
                <h2>{sale.step === "sending" ? t("pos.sending") : sale.method === "cash" ? t("pos.printing") : t("pos.printingCard")}</h2>
                <p className="sale-sum">{money(sale.method === "mixed" ? cardDue : total)}</p>
                {sale.method === "mixed" ? (
                  <p className="muted">
                    {t("pos.byCash")}: {money(cashDue)} · {t("pos.total")}: {money(total)}
                  </p>
                ) : null}
                {sale.method !== "cash" ? <p className="muted small">{t("pos.cancelOnDevice")}</p> : null}
              </>
            ) : sale.step === "done" ? (
              <>
                <div className="sale-icon">
                  <Icon name="check" size={44} />
                </div>
                <h2>{t("pos.done")}</h2>
                {sale.change > 0 ? (
                  <p className="sale-change">
                    <span>{t("pos.changeLive")}</span>
                    <strong>{money(sale.change)}</strong>
                  </p>
                ) : (
                  <p className="sale-sum">{money(sale.total)}</p>
                )}
                <p className="muted">
                  {t("pos.receiptNo")} № {sale.rseq ?? "—"} · {t("receipts.fiscal")} {sale.fiscal ?? "—"}
                </p>
                <button
                  type="button"
                  className="btn-pay"
                  autoFocus
                  onClick={() => {
                    setSale(null);
                    searchRef.current?.focus();
                  }}
                >
                  {t("pos.next")}
                </button>
              </>
            ) : sale.step === "failed" ? (
              <>
                <div className="sale-icon">
                  <Icon name="alert" size={40} />
                </div>
                <h2>{t("pos.failed")}</h2>
                <p>{sale.message}</p>
                <p className="muted">{t("pos.failedKeep")}</p>
                <div className="sale-actions">
                  <button type="button" className="btn btn-ghost" onClick={() => setSale(null)}>
                    {t("common.close")}
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => void pay()}>
                    {t("pos.retryPay")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="sale-icon">
                  <Icon name="alert" size={40} />
                </div>
                <h2>{t("pos.unknown")}</h2>
                <p>{t("pos.unknownHelp")}</p>
                <div className="sale-actions">
                  <button type="button" className="btn btn-ghost" onClick={() => setSale(null)}>
                    {t("common.close")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      const { jobId, method: m, change: c } = sale;
                      setSale({ step: "printing", method: m });
                      void follow(jobId, m, c);
                    }}
                  >
                    {t("pos.checkAgain")}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
