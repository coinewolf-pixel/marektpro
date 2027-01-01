"use client";

import { useEffect, useRef, useState } from "react";
import {
  EMPTY_DELIVERY,
  LABEL_SIZES,
  attachScanner,
  deliveryTotal,
  formatAmdAmount,
  hasPermission,
  lineMoney,
  parsePrice,
  parseQty,
  receiveProduct,
  receiveScan,
  roundQty,
  sameDelivery,
  settleReceive,
  type DeliveryInfo,
  type ReceiveLine,
  type Role,
  type ScanTarget,
} from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { CameraButton, CameraScan, isTouch } from "@/components/CameraScan";
import { Icon } from "@/components/Icon";
import { ConfirmButton } from "@/components/ConfirmButton";
import { EInvoiceButton, EInvoicePanel } from "@/components/EInvoicePanel";
import { NumberInput } from "@/components/NumberInput";
import { PayNow } from "@/components/PayNow";
import { EMPTY_PRODUCT, ProductDrawer, findBarcode, type CabinetProduct, type ProductForm } from "@/components/ProductDrawer";
import type { BranchOption } from "@/components/BranchFilter";
import { fetchDeliveries, type DeliveryRow } from "@/components/DeliveryLog";
import type { OpenInvoice } from "@/lib/einvoices";
import { formatDateTime } from "@/lib/format";
import { dayOf } from "@/lib/period";
import { taxMessage } from "@/lib/tax-words";
import { labelSize, printLabels, rememberLabelSize } from "@/lib/print-labels";
import { unitLabel } from "@/lib/units";

const DRAFT_KEY = "mp_receive";

interface Draft {
  batchId: string;
  lines: ReceiveLine[];
  delivery: DeliveryInfo;
  /** Оплачено поставщику сразу; пусто: ничего. */
  paid?: number;
  payMethod?: "cash" | "bank";
}

const newDraft = (lines: ReceiveLine[] = []): Draft => ({ batchId: crypto.randomUUID(), lines, delivery: EMPTY_DELIVERY });

function loadDraft(): Draft {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "") as Draft;
    if (saved.batchId && Array.isArray(saved.lines)) return { ...saved, delivery: { ...EMPTY_DELIVERY, ...saved.delivery } };
  } catch {
    // черновика нет
  }
  return newDraft();
}

/** Счета, которые сайт сам взял из e-Invoicing. */
interface TaxInbox {
  connected: boolean;
  blocked: boolean;
  error: string;
  syncedAt: string | null;
  running: boolean;
  loaded: number;
  invoices: OpenInvoice[];
}

/** Приёмка на склад сканером: скан прибавляет штуку, весовая этикетка прибавляет вес, новый код ждёт карточку. */
export function ReceivePanel({ role, products, branches, branchId, onChanged }: {
  role: Role;
  products: CabinetProduct[];
  branches: BranchOption[];
  /** Филиал из общего фильтра: «all», если выбраны все. */
  branchId: string;
  onChanged: () => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const [draft, setDraft] = useState<Draft>({ batchId: "", lines: [], delivery: EMPTY_DELIVERY });
  const [past, setPast] = useState<DeliveryRow[]>([]);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<ProductForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  const [lastCode, setLastCode] = useState("");
  const [error, setError] = useState("");
  const [received, setReceived] = useState<Array<{ product: CabinetProduct; qty: number }> | null>(null);
  const [size, setSize] = useState<string>(LABEL_SIZES[0]);
  const [target, setTarget] = useState("");
  /** Счета из файла e-Invoicing, пока по ним принимают товар. */
  const [invoices, setInvoices] = useState<OpenInvoice[] | null>(null);
  const [tax, setTax] = useState<TaxInbox | null>(null);
  const [fromTax, setFromTax] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const canCost = hasPermission(role, "cost_view");
  const canPay = hasPermission(role, "payables");

  const branch = branches.find((b) => b.id === (target || branchId)) ?? branches[0];
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = settleReceive(draft.lines, products);
  const known = lines.filter((line) => line.productId);
  const totalQty = roundQty(known.reduce((sum, line) => sum + line.qty, 0));
  const costOf = (line: ReceiveLine) => line.costPriceAmd ?? byId.get(line.productId ?? "")?.costPriceAmd ?? null;
  const total = deliveryTotal(known.map((line) => ({ qty: line.qty, costPriceAmd: costOf(line) })));
  const waiting = tax?.invoices.filter((invoice) => !invoice.problem).length ?? 0;
  const suppliers = [...new Set(past.map((row) => row.supplier).filter(Boolean))].sort();
  const twice = sameDelivery(past.filter((row) => !row.canceledAt), draft.delivery);
  const setDelivery = (values: Partial<DeliveryInfo>) => setDraft((prev) => ({ ...prev, delivery: { ...prev.delivery, ...values } }));
  const name = (p: CabinetProduct) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;

  useEffect(() => {
    setDraft(loadDraft());
    setSize(labelSize());
    void loadPast();
  }, []);
  useEffect(() => {
    if (!draft.batchId) return;
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // без черновика приёмка просто не переживёт закрытие вкладки
    }
  }, [draft]);

  // код без карточки: сразу показываем, что это за товар, чтобы не открывать карточку вслепую
  const [names, setNames] = useState<Record<string, string>>({});
  const nameless = lines.filter((line) => !line.productId && !line.isPlu && names[line.code] === undefined).map((line) => line.code).join(" ");
  useEffect(() => {
    for (const code of nameless.split(" ").filter(Boolean)) {
      void findBarcode(code).then((hit) => {
        // спросить не удалось: попробуем ещё раз после следующего скана
        if (hit !== undefined) setNames((prev) => ({ ...prev, [code]: hit ? (locale === "hy" ? hit.nameHy : hit.nameRu) : "" }));
      });
    }
  }, [nameless]);

  async function loadTax() {
    const res = canCost ? await fetch("/api/tax/invoices").catch(() => null) : null;
    if (res?.ok) setTax((await res.json()) as TaxInbox);
  }
  useEffect(() => {
    void loadTax();
  }, [canCost]);
  useEffect(() => {
    if (!tax?.running) return;
    const timer = window.setTimeout(() => void loadTax(), 4000);
    return () => window.clearTimeout(timer);
  }, [tax]);

  async function loadPast() {
    const rows = await fetchDeliveries("all");
    if (rows) setPast(rows);
  }

  const refocus = () => {
    if (!isTouch()) inputRef.current?.focus();
  };

  const update = (change: (rows: ReceiveLine[]) => ReceiveLine[]) => {
    setReceived(null);
    setError("");
    setDraft((prev) => ({ ...prev, lines: change(settleReceive(prev.lines, products)) }));
  };
  const same = (a: ReceiveLine, b: ReceiveLine) => a.productId === b.productId && a.code === b.code;
  const patch = (line: ReceiveLine, values: Partial<ReceiveLine>) =>
    update((rows) => rows.map((row) => (same(row, line) ? { ...row, ...values } : row)));
  const remove = (line: ReceiveLine) => update((rows) => rows.filter((row) => !same(row, line)));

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
    return product ? `${name(product)} · ${qty} ${unitLabel(product.unit, t)}` : `${names[lastCode] || lastCode} · ${t(names[lastCode] ? "receive.inBase" : "receive.unknown")}`;
  };
  const latest = useRef({ scan, blocked: false });
  latest.current = { scan, blocked: Boolean(form) || busy || Boolean(invoices) || fromTax };
  useEffect(
    () => attachScanner(window as unknown as ScanTarget, (code) => latest.current.scan(code), () => latest.current.blocked),
    []
  );
  useEffect(() => {
    if (!form) refocus();
  }, [form]);

  const needle = query.trim().toLowerCase();
  const matches =
    needle.length < 2
      ? []
      : products.filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(needle)).slice(0, 8);

  function pick(productId: string) {
    update((rows) => receiveProduct(rows, productId));
    setQuery("");
    refocus();
  }

  function submitQuery() {
    const text = query.trim();
    if (!text) return;
    const exact = products.find((p) => p.barcodes.includes(text) || p.sku.toLowerCase() === text.toLowerCase());
    if (exact) return pick(exact.id);
    if (matches.length === 1) return pick(matches[0]!.id);
    if (matches.length > 0 || !/^[\x21-\x7e]{4,}$/.test(text)) return;
    update((rows) => receiveScan(rows, text, products));
    setQuery("");
  }

  async function accept() {
    if (busy || known.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/stock", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "receive",
          batchId: draft.batchId,
          branchId: branch?.id,
          delivery: draft.delivery,
          ...(canPay && draft.paid && draft.delivery.supplier.trim() ? { paid: { amountAmd: draft.paid, method: draft.payMethod ?? "cash" } } : {}),
          lines: known.map((line) => ({ productId: line.productId, qty: line.qty, costPriceAmd: line.costPriceAmd, expiresOn: line.expiresOn || null })),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; messageHy?: string; messageRu?: string };
        if (body.error === "already_received") {
          // прошлый ответ потерялся по дороге: приёмка записана, второй раз не прибавляем
          setDraft(newDraft());
          await onChanged();
        }
        setError(body.error === "already_received" ? t("receive.already") : (locale === "hy" ? body.messageHy : body.messageRu) || t("common.error"));
        return;
      }
      setReceived(known.flatMap((line) => (byId.has(line.productId!) ? [{ product: byId.get(line.productId!)!, qty: line.qty }] : [])));
      setDraft(newDraft(lines.filter((line) => !line.productId)));
      await Promise.all([onChanged(), loadPast()]);
    } catch {
      setError(t("error.network"));
    } finally {
      setBusy(false);
      refocus();
    }
  }

  // на вес клеится одна этикетка, на штучный товар по одной на каждую штуку
  const perPiece = (received ?? []).map(({ product, qty }) => ({ product, copies: Number.isInteger(qty) && product.unit === "հատ" ? qty : 1 }));
  const pieces = perPiece.reduce((sum, row) => sum + row.copies, 0);

  if (fromTax && tax) {
    return (
      <EInvoicePanel
        {...{ role, products, branches, branchId }}
        invoices={tax.invoices}
        title={t("tax.title")}
        note={
          <div className="row tax-acts">
            <span className="muted">{tax.running ? t("tax.running").replace("{n}", String(tax.loaded)) : tax.syncedAt ? t("tax.updated").replace("{time}", formatDateTime(tax.syncedAt)) : t("tax.never")}</span>
            {tax.blocked ? null : (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={tax.running}
                onClick={() => {
                  setTax({ ...tax, running: true, loaded: 0 });
                  void fetch("/api/tax/invoices", { method: "POST" }).catch(() => null);
                }}
              >
                {t("tax.refresh")}
              </button>
            )}
            {tax.error ? <span className="tag warn">{taxMessage(tax.error, locale)}</span> : null}
            {tax.blocked ? <span className="banner warn">{t("tax.blocked")}</span> : null}
          </div>
        }
        onChanged={async () => void (await Promise.all([onChanged(), loadPast(), loadTax()]))}
        onClose={() => setFromTax(false)}
      />
    );
  }
  if (invoices) {
    return (
      <EInvoicePanel
        {...{ invoices, role, products, branches, branchId }}
        onChanged={async () => void (await Promise.all([onChanged(), loadPast()]))}
        onClose={() => setInvoices(null)}
      />
    );
  }
  return (
    <section className="receive">
      <div className="receive-intro">
        <p className="muted">{t("receive.hint")}</p>
        {tax?.connected ? (
          <button type="button" className={`btn ${waiting ? "btn-primary" : "btn-ghost"}`} onClick={() => setFromTax(true)}>
            <Icon name="receipts" size={18} /> {t("tax.title")}: {waiting}
          </button>
        ) : tax && hasPermission(role, "tax_account") ? (
          <a className="btn btn-ghost" href="/app/settings#e-invoicing">
            {t("tax.connect")}
          </a>
        ) : null}
        {canCost ? <EInvoiceButton onOpen={setInvoices} onError={setError} /> : null}
      </div>
      <div className="invoice-head">
        <label className="field grow">
          {t("delivery.supplier")}
          <input list="mp-suppliers" maxLength={120} value={draft.delivery.supplier} onChange={(e: any) => setDelivery({ supplier: e.target.value })} />
          <datalist id="mp-suppliers">
            {suppliers.map((supplier) => (
              <option key={supplier} value={supplier} />
            ))}
          </datalist>
        </label>
        <label className="field">
          {t("delivery.number")}
          <input maxLength={40} value={draft.delivery.number} onChange={(e: any) => setDelivery({ number: e.target.value })} />
        </label>
        <label className="field">
          {t("delivery.date")}
          <input type="date" value={draft.delivery.date ?? ""} onChange={(e: any) => setDelivery({ date: e.target.value || null })} />
        </label>
      </div>
      {canPay && draft.delivery.supplier.trim() && known.length > 0 ? (
        <PayNow total={total} value={draft} onChange={(next) => setDraft((prev) => ({ ...prev, ...next }))} />
      ) : null}
      {twice ? <p className="banner warn">{t("delivery.twice").replace("{date}", new Date(twice.createdAt).toLocaleDateString("ru-RU"))}</p> : null}
      {camera ? <CameraScan message={scanAnswer()} paused={Boolean(form) || busy} onScan={scan} onClose={() => setCamera(false)} /> : null}
      <div className="receive-top">
        <div className="scanbox">
          <label className="search-box">
            <Icon name="barcode" />
            <input
              ref={inputRef}
              autoComplete="off"
              placeholder={t("receive.placeholder")}
              aria-label={t("receive.placeholder")}
              value={query}
              onChange={(e: any) => setQuery(e.target.value)}
              onKeyDown={(e: any) => {
                if (e.key === "Enter") submitQuery();
                if (e.key === "Escape") setQuery("");
              }}
            />
            <CameraButton active={camera} onClick={() => setCamera(!camera)} />
          </label>
          {needle.length >= 2 ? (
            <div className="scan-matches">
              {matches.map((p) => (
                <button key={p.id} type="button" onClick={() => pick(p.id)}>
                  <b>{name(p)}</b>
                  <span className="muted small">{p.barcodes[0] ?? p.sku}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...EMPTY_PRODUCT,
                    ...(/^\d{4,}$/.test(needle) ? { barcodes: needle } : { nameHy: query.trim(), nameRu: query.trim() }),
                  })
                }
              >
                <b>
                  + {t("receive.create")} «{query.trim()}»
                </b>
              </button>
            </div>
          ) : null}
        </div>
        {branches.length > 1 ? (
          <label className="field">
            {t("receive.branch")}
            <select value={branch?.id ?? ""} onChange={(e: any) => setTarget(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {error ? <p className="error">{error}</p> : null}
      {received ? (
        <div className="banner receive-done">
          <b>
            {t("receive.done")} {received.length}
          </b>
          <select
            aria-label={t("label.size")}
            title={t("label.size")}
            value={size}
            onChange={(e: any) => {
              setSize(e.target.value);
              rememberLabelSize(e.target.value);
            }}
          >
            {LABEL_SIZES.map((s) => (
              <option key={s} value={s}>
                {s.replace("x", " × ")}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => printLabels(received.map(({ product }) => ({ product, copies: 1 })), size)}>
            <Icon name="printer" size={18} /> {t("receive.printTags")} ({received.length})
          </button>
          {pieces > received.length ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => printLabels(perPiece, size)}>
              {t("receive.printAll")} ({pieces})
            </button>
          ) : null}
        </div>
      ) : null}

      {lines.length === 0 && !received ? <div className="card empty">{t("receive.empty")}</div> : null}
      {lines.length > 0 ? (
        <div className="table-wrap">
          <table className="table stack receive-table">
            <thead>
              <tr>
                <th>{t("products.name")}</th>
                <th>{t("stock.qty")}</th>
                {canCost ? <th>{t("products.cost")}</th> : null}
                {canCost ? <th className="num">{t("delivery.sum")}</th> : null}
                <th className="num">{t("receive.after")}</th>
                <th aria-label={t("products.delete")} />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = line.productId ? byId.get(line.productId) : undefined;
                return (
                  <tr key={line.productId ?? line.code} className={!product ? "unknown" : index === 0 ? "picked" : ""}>
                    <td>
                      <b>{product ? name(product) : line.isPlu ? `PLU ${line.code}` : names[line.code] || line.code}</b>
                      <div className="muted small">{product ? (product.barcodes[0] ?? product.sku) : names[line.code] ? `${line.code} · ${t("receive.inBase")}` : t("receive.unknown")}</div>
                      {!product ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => setForm({ ...EMPTY_PRODUCT, ...(line.isPlu ? { weightPlu: line.code, unit: "կգ" } : { barcodes: line.code }) })}
                        >
                          {t("receive.create")}
                        </button>
                      ) : line.expiresOn === undefined ? (
                        <button type="button" className="link-btn" onClick={() => patch(line, { expiresOn: "" })}>
                          + {t("exp.addLine")}
                        </button>
                      ) : (
                        <span className="exp-line">
                          {t("exp.until")}
                          <input type="date" aria-label={t("exp.until")} value={line.expiresOn} onChange={(e: any) => patch(line, { expiresOn: e.target.value })} />
                          {line.expiresOn && line.expiresOn < dayOf(Date.now()) ? <b className="tag bad">{t("exp.over")}</b> : null}
                        </span>
                      )}
                    </td>
                    <td data-label={t("stock.qty")}>
                      <span className="stepper">
                        <button type="button" aria-label="−" onClick={() => (line.qty > 1 ? patch(line, { qty: roundQty(line.qty - 1) }) : remove(line))}>
                          <Icon name="minus" size={18} />
                        </button>
                        <NumberInput value={line.qty} parse={parseQty} label={t("stock.qty")} onCommit={(qty) => patch(line, { qty })} />
                        <button type="button" aria-label="+" onClick={() => patch(line, { qty: roundQty(line.qty + 1) })}>
                          <Icon name="plus" size={18} />
                        </button>
                      </span>
                    </td>
                    {canCost ? (
                      <td data-label={t("products.cost")} className="cost">
                        {product ? (
                          <NumberInput
                            parse={parsePrice}
                            value={line.costPriceAmd ?? product.costPriceAmd ?? 0}
                            label={t("products.cost")}
                            onCommit={(cost) => patch(line, { costPriceAmd: cost })}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                    {canCost ? (
                      <td data-label={t("delivery.sum")} className="num">
                        {product && costOf(line) !== null ? `${formatAmdAmount(lineMoney(line.qty, costOf(line)!, 0).totalAmd)} ${t("common.amd")}` : "—"}
                      </td>
                    ) : null}
                    <td data-label={t("receive.after")} className="num">
                      {product ? (
                        <>
                          <span className="muted">{product.stockQty} → </span>
                          <b>
                            {roundQty(product.stockQty + line.qty)} {unitLabel(product.unit, t)}
                          </b>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="actions">
                      <button type="button" className="icon-btn" aria-label={t("products.delete")} onClick={() => remove(line)}>
                        <Icon name="close" size={18} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {lines.length > 0 ? (
        <div className="receive-bar">
          <span>
            {t("receive.positions")}: <b>{known.length}</b> · {t("stock.qty")}: <b>{totalQty}</b>
            {canCost ? (
              <>
                {" "}
                · {t("delivery.total")}: <b>{formatAmdAmount(total)} {t("common.amd")}</b>
              </>
            ) : null}
          </span>
          {lines.length > known.length ? (
            <span className="tag warn">
              {t("receive.unknownCount")}: {lines.length - known.length}
            </span>
          ) : null}
          <ConfirmButton label={t("receive.clear")} onConfirm={() => setDraft(newDraft())}>
            <Icon name="trash" size={18} />
          </ConfirmButton>
          <button type="button" className="btn btn-primary" disabled={busy || known.length === 0} onClick={() => void accept()}>
            {busy ? t("common.loading") : t("receive.accept")}
          </button>
        </div>
      ) : null}

      {form ? (
        <ProductDrawer
          initial={form}
          canCost={canCost}
          onClose={() => setForm(null)}
          onSaved={async (product) => {
            const typed = query.trim();
            await onChanged();
            // карточка создана из поиска, а не из строки списка: сразу добавляем её в приёмку
            if (typed) update((rows) => receiveProduct(rows, product.id));
            setQuery("");
            setForm(null);
          }}
        />
      ) : null}
    </section>
  );
}
