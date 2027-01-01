import { useCallback, useEffect, useRef, useState } from "react";
import {
  deliveryTotal,
  EMPTY_DELIVERY,
  formatAmdAmount,
  lineMoney,
  parsePrice,
  parseQty,
  receiveProduct,
  receiveScan,
  roundQty,
  sameDelivery,
  settleReceive,
  type DeliveryInfo,
  type Locale,
  type ReceiveLine,
} from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import type { DeliveryRecord, ProductRecord } from "../shared/types";
import { CameraButton, CameraScan, onPhone } from "./Camera";
import { printTags } from "./slips";
import { DeliveryList } from "./DeliveryList";
import { EMPTY_PRODUCT, ProductDrawer, type ProductForm } from "./ProductDrawer";
import { dt, unitLabel } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

/** Незаконченная приёмка переживает закрытие программы: коробку в сто позиций не сканируют заново. */
const DRAFT_KEY = "marketpro.receive";

interface Draft {
  batchId: string;
  lines: ReceiveLine[];
  delivery: DeliveryInfo;
}

function newDraft(): Draft {
  return { batchId: crypto.randomUUID(), lines: [], delivery: EMPTY_DELIVERY };
}

function loadDraft(): Draft {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "") as Draft;
    if (saved.batchId && Array.isArray(saved.lines)) return { ...saved, delivery: { ...EMPTY_DELIVERY, ...saved.delivery } };
  } catch {
    // черновика нет
  }
  return newDraft();
}

/** Поле количества или цены: значение применяется по Enter или уходу из поля. */
function NumberInput({ value, label, parse, onCommit }: { value: number; label: string; parse: (text: string) => number | null; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? String(value)}
      inputMode="decimal"
      aria-label={label}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => {
        const next = parse(draft ?? "");
        if (next !== null) onCommit(next);
        setDraft(null);
      }}
    />
  );
}

/** Сегодня по часам кассы, ГГГГ-ММ-ДД. */
const localDay = () => new Date().toLocaleDateString("sv-SE");

export function ReceiveView({ locale, products, canCost, startWith, onReload, onClose }: {
  locale: Locale;
  products: ProductRecord[];
  canCost: boolean;
  /** Товар, выбранный кнопкой «+» в списке. */
  startWith: string | null;
  onReload: () => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => {
    const saved = loadDraft();
    return startWith ? { ...saved, lines: receiveProduct(saved.lines, startWith) } : saved;
  });
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<ProductForm | null>(null);
  const [camera, setCamera] = useState(false);
  const [lastCode, setLastCode] = useState("");
  const [clearing, setClearing] = useState(false);
  const [received, setReceived] = useState<Array<{ productId: string; qty: number; unit: string }> | null>(null);
  const [past, setPast] = useState<{ deliveries: DeliveryRecord[]; suppliers: string[] }>({ deliveries: [], suppliers: [] });
  const { busy, error, run } = useDeviceAction(locale);
  const inputRef = useRef<HTMLInputElement>(null);

  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = settleReceive(draft.lines, products);
  const known = lines.filter((line) => line.productId);
  const unknown = lines.length - known.length;
  const totalQty = roundQty(known.reduce((sum, line) => sum + line.qty, 0));
  const costOf = (line: ReceiveLine) => line.costPriceAmd ?? byId.get(line.productId ?? "")?.costPriceAmd ?? null;
  const total = deliveryTotal(known.map((line) => ({ qty: line.qty, costPriceAmd: costOf(line) })));
  const twice = sameDelivery(past.deliveries, draft.delivery);
  const setDelivery = (values: Partial<DeliveryInfo>) => setDraft((prev) => ({ ...prev, delivery: { ...prev.delivery, ...values } }));
  const name = (p: ProductRecord) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;

  // код без карточки: сразу показываем, что это за товар, чтобы не открывать карточку вслепую
  const [names, setNames] = useState<Record<string, string>>({});
  const asking = useRef(new Set<string>());
  const nameless = lines.filter((line) => !line.productId && !line.isPlu && names[line.code] === undefined).map((line) => line.code).join(" ");
  useEffect(() => {
    for (const code of nameless.split(" ").filter(Boolean)) {
      // каждый ответ меняет список: о коде, который уже спросили, второй раз не спрашиваем
      if (asking.current.has(code)) continue;
      asking.current.add(code);
      void window.marketpro
        .lookupBarcode(code)
        .catch(() => ({ hit: null, asked: false }))
        .then(({ hit, asked }) => {
          asking.current.delete(code);
          // спросить не удалось: попробуем ещё раз после следующего скана
          if (asked) setNames((prev) => ({ ...prev, [code]: hit ? (locale === "hy" ? hit.nameHy : hit.nameRu) : "" }));
        });
    }
  }, [nameless]);

  const loadPast = useCallback(async () => setPast(await window.marketpro.listDeliveries()), []);
  useEffect(() => {
    void loadPast().catch(() => undefined);
  }, [loadPast]);
  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // без черновика приёмка просто не переживёт перезапуск
    }
  }, [draft]);

  // на телефоне курсор в поле поднимает клавиатуру; сканер и камера работают и без него
  const refocus = () => {
    if (!onPhone()) inputRef.current?.focus();
  };
  const update = (change: (lines: ReceiveLine[]) => ReceiveLine[]) => {
    setReceived(null);
    setDraft((prev) => ({ ...prev, lines: change(settleReceive(prev.lines, products)) }));
  };
  const patch = (target: ReceiveLine, values: Partial<ReceiveLine>) =>
    update((rows) => rows.map((row) => (row.productId === target.productId && row.code === target.code ? { ...row, ...values } : row)));
  const remove = (target: ReceiveLine) => update((rows) => rows.filter((row) => row.productId !== target.productId || row.code !== target.code));

  const scan = (code: string) => {
    setLastCode(code);
    // сначала закрываем поле количества, в котором стоял курсор: набранное до скана число сохраняется
    (document.activeElement as HTMLElement | null)?.blur();
    setQuery("");
    update((rows) => receiveScan(rows, code, products));
    refocus();
  };
  /** Что вышло из последнего скана камерой: товар и сколько его уже в списке, или код без карточки. */
  const scanAnswer = () => {
    if (!lastCode || !lines[0]) return "";
    const { productId, qty } = lines[0];
    const product = productId ? byId.get(productId) : undefined;
    return product ? `${name(product)} · ${qty} ${unitLabel(locale, product.unit)}` : `${names[lastCode] || lastCode} · ${dt(locale, names[lastCode] ? "receive.inBase" : "receive.unknown")}`;
  };
  const latest = useRef({ scan, blocked: false });
  latest.current = { scan, blocked: Boolean(form) || busy };
  useEffect(() => listenForScans((code) => latest.current.scan(code), () => latest.current.blocked), []);
  useEffect(() => {
    if (!form) refocus();
  }, [form]);

  const needle = query.trim().toLowerCase();
  const matches = needle.length < 2 ? [] : products
    .filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(needle))
    .slice(0, 8);

  const submitQuery = () => {
    const text = query.trim();
    if (!text) return;
    const exact = products.find((p) => p.barcodes.includes(text) || p.sku.toLowerCase() === text.toLowerCase());
    if (exact) update((rows) => receiveProduct(rows, exact.id));
    else if (matches.length === 1) update((rows) => receiveProduct(rows, matches[0]!.id));
    else if (matches.length === 0 && /^[\x21-\x7e]{4,}$/.test(text)) update((rows) => receiveScan(rows, text, products));
    else return;
    setQuery("");
  };

  const accept = () =>
    run(async () => {
      await window.marketpro.receiveStock({
        batchId: draft.batchId,
        lines: known.map((line) => ({ productId: line.productId!, qty: line.qty, costPriceAmd: line.costPriceAmd, expiresOn: line.expiresOn || null })),
        delivery: draft.delivery,
      }).catch((err: unknown) => {
        // приёмка уже прошла, а программа закрылась раньше, чем список очистился
        if (String(err).includes("already_received")) setDraft(newDraft());
        throw err;
      });
      setReceived(known.map((line) => ({ productId: line.productId!, qty: line.qty, unit: byId.get(line.productId!)?.unit ?? "" })));
      setDraft({ ...newDraft(), lines: lines.filter((line) => !line.productId) });
      await loadPast();
      await onReload();
    });

  // на вес клеится одна этикетка, на штучный товар по одной на каждую штуку
  const perPiece = (received ?? []).map((row) => ({ productId: row.productId, copies: Number.isInteger(row.qty) && row.unit === "հատ" ? row.qty : 1 }));
  const pieceCount = perPiece.reduce((sum, row) => sum + row.copies, 0);

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h2>{dt(locale, "receive.title")}</h2>
          <span className="muted wide-only">{dt(locale, "receive.hint")}</span>
        </div>
        <button data-back onClick={onClose}>{dt(locale, "receive.back")}</button>
      </div>

      <div className="invoice-head">
        <label className="grow">
          {dt(locale, "delivery.supplier")}
          <input list="mp-suppliers" maxLength={120} value={draft.delivery.supplier} onChange={(e) => setDelivery({ supplier: e.target.value })} />
          <datalist id="mp-suppliers">{past.suppliers.map((supplier) => <option key={supplier} value={supplier} />)}</datalist>
        </label>
        <label>
          {dt(locale, "delivery.number")}
          <input maxLength={40} value={draft.delivery.number} onChange={(e) => setDelivery({ number: e.target.value })} />
        </label>
        <label>
          {dt(locale, "delivery.date")}
          <input type="date" value={draft.delivery.date ?? ""} onChange={(e) => setDelivery({ date: e.target.value || null })} />
        </label>
      </div>
      {twice && <div className="low-note">{dt(locale, "delivery.twice").replace("{date}", new Date(twice.createdAt).toLocaleDateString("ru-RU"))}</div>}

      {camera && <CameraScan locale={locale} message={scanAnswer()} paused={Boolean(form) || busy} onScan={scan} onClose={() => setCamera(false)} />}
      <div className="scanbox">
        <input
          ref={inputRef}
          value={query}
          placeholder={dt(locale, "receive.placeholder")}
          aria-label={dt(locale, "receive.placeholder")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitQuery();
            if (e.key === "Escape") setQuery("");
          }}
        />
        <CameraButton locale={locale} active={camera} onClick={() => setCamera(!camera)} />
        {needle.length >= 2 && (
          <div className="scan-matches">
            {matches.map((p) => (
              <button key={p.id} onClick={() => { update((rows) => receiveProduct(rows, p.id)); setQuery(""); refocus(); }}>
                <b>{name(p)}</b><span className="muted">{p.barcodes[0] ?? p.sku} · {p.stockQty} {unitLabel(locale, p.unit)}</span>
              </button>
            ))}
            <button onClick={() => setForm({ ...EMPTY_PRODUCT, ...(/^\d{4,}$/.test(needle) ? { barcodes: needle } : { nameHy: query.trim(), nameRu: query.trim() }) })}>
              + {dt(locale, "receive.create")} «{query.trim()}»
            </button>
          </div>
        )}
      </div>

      {received && (
        <div className="success-banner row">
          <span className="grow">{dt(locale, "receive.done")} {received.length}</span>
          <button disabled={busy} onClick={() => void run(() => printTags(received.map((row) => ({ productId: row.productId, copies: 1 }))))}>
            {dt(locale, "receive.printTags")} ({received.length})
          </button>
          {pieceCount > received.length && (
            <button disabled={busy} onClick={() => void run(() => printTags(perPiece))}>
              {dt(locale, "receive.printAll")} ({pieceCount})
            </button>
          )}
        </div>
      )}
      {error && <div className="error">{error}</div>}

      {lines.length === 0 && !received && <div className="empty">{dt(locale, "receive.empty")}</div>}
      {lines.length > 0 && (
        <table className="data receive">
          <thead>
            <tr>
              <th>{dt(locale, "cart.product")}</th>
              <th className="num">{dt(locale, "receive.now")}</th>
              <th>{dt(locale, "receive.qty")}</th>
              {canCost && <th>{dt(locale, "products.cost")}</th>}
              {canCost && <th className="num">{dt(locale, "delivery.sum")}</th>}
              <th className="num">{dt(locale, "receive.after")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const product = line.productId ? byId.get(line.productId) : undefined;
              return (
                <tr key={line.productId ?? line.code} className={`${product ? "" : "unknown"} ${index === 0 ? "last" : ""}`}>
                  <td className="cart-name">
                    <b>{product ? name(product) : line.isPlu ? `PLU ${line.code}` : names[line.code] || line.code}</b>
                    <span>{product ? (product.barcodes[0] ?? product.sku) : names[line.code] ? `${line.code} · ${dt(locale, "receive.inBase")}` : dt(locale, "receive.unknown")}</span>
                    {product && line.expiresOn === undefined && (
                      <button className="link-btn" onClick={() => patch(line, { expiresOn: "" })}>+ {dt(locale, "receive.expiry")}</button>
                    )}
                    {product && line.expiresOn !== undefined && (
                      <label className="exp-line">
                        {dt(locale, "receive.expiresOn")}
                        <input type="date" value={line.expiresOn} onChange={(e) => patch(line, { expiresOn: e.target.value })} />
                        {line.expiresOn && line.expiresOn < localDay() ? <b className="tag bad">{dt(locale, "receive.expired")}</b> : null}
                      </label>
                    )}
                  </td>
                  <td className="num muted" data-label={dt(locale, "receive.now")}>{product ? `${product.stockQty} ${unitLabel(locale, product.unit)}` : "—"}</td>
                  <td data-label={dt(locale, "receive.qty")}>
                    <span className="stepper">
                      <button aria-label="−" onClick={() => (line.qty > 1 ? patch(line, { qty: roundQty(line.qty - 1) }) : remove(line))}>−</button>
                      <NumberInput value={line.qty} parse={parseQty} label={dt(locale, "receive.qty")} onCommit={(qty) => patch(line, { qty })} />
                      <button aria-label="+" onClick={() => patch(line, { qty: roundQty(line.qty + 1) })}>+</button>
                    </span>
                  </td>
                  {canCost && (
                    <td data-label={dt(locale, "products.cost")}>
                      {product && (
                        <span className="cost">
                          <NumberInput
                            parse={parsePrice}
                            value={line.costPriceAmd ?? product.costPriceAmd ?? 0}
                            label={dt(locale, "products.cost")}
                            onCommit={(cost) => patch(line, { costPriceAmd: cost })}
                          /> ֏
                        </span>
                      )}
                    </td>
                  )}
                  {canCost && <td className="num" data-label={dt(locale, "delivery.sum")}>{product && costOf(line) !== null ? `${formatAmdAmount(lineMoney(line.qty, costOf(line)!, 0).totalAmd)} ֏` : "—"}</td>}
                  <td className="num" data-label={dt(locale, "receive.after")}>{product ? <b>{roundQty(product.stockQty + line.qty)} {unitLabel(locale, product.unit)}</b> : "—"}</td>
                  <td className="actions">
                    {!product && (
                      <button className="accent" onClick={() => setForm({ ...EMPTY_PRODUCT, ...(line.isPlu ? { weightPlu: line.code, unit: "կգ" } : { barcodes: line.code }) })}>
                        {dt(locale, "receive.create")}
                      </button>
                    )}
                    <button className="icon-btn" aria-label={dt(locale, "products.delete")} onClick={() => remove(line)}>×</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {lines.length > 0 && (
        <div className="savebar">
          <span className="grow">
            {dt(locale, "receive.positions")}: <b>{known.length}</b> · {dt(locale, "receive.qty")}: <b>{formatAmdAmount(Math.floor(totalQty))}{totalQty % 1 ? `,${String(totalQty).split(".")[1]}` : ""}</b>
            {canCost && <> · {dt(locale, "delivery.total")}: <b>{formatAmdAmount(total)} ֏</b></>}
            {unknown > 0 && <span className="tag warn">{dt(locale, "receive.unknownCount")}: {unknown}</span>}
          </span>
          <button
            className={clearing ? "danger" : ""}
            onBlur={() => setClearing(false)}
            onClick={() => {
              if (!clearing) return setClearing(true);
              setClearing(false);
              setDraft(newDraft());
              refocus();
            }}
          >
            {dt(locale, clearing ? "receive.clearSure" : "receive.clear")}
          </button>
          <button className="accent" disabled={busy || known.length === 0} onClick={() => void accept()}>{dt(locale, "receive.accept")}</button>
        </div>
      )}

      {lines.length === 0 && <DeliveryList locale={locale} rows={past.deliveries} />}

      {form && (
        <ProductDrawer
          locale={locale}
          initial={form}
          canCost={canCost}
          onClose={() => setForm(null)}
          onSaved={async (product) => {
            const typed = query.trim();
            await onReload();
            // карточка создана из поиска, а не из строки списка: сразу добавляем её в приёмку
            if (typed) update((rows) => receiveProduct(rows, product.id));
            setQuery("");
            setForm(null);
          }}
        />
      )}
    </div>
  );
}
