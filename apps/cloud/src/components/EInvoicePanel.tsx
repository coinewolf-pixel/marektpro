"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { attachScanner, formatAmdAmount, hasPermission, matchProductByBarcode, parseQty, plainBarcode, roundMoney, roundQty, type Role, type ScanTarget } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { CameraButton, CameraScan, isTouch } from "@/components/CameraScan";
import { Icon } from "@/components/Icon";
import { NumberInput } from "@/components/NumberInput";
import { PayNow, type PaidNow } from "@/components/PayNow";
import { EMPTY_PRODUCT, ProductDrawer, findBarcode, type CabinetProduct, type ProductForm } from "@/components/ProductDrawer";
import type { BranchOption } from "@/components/BranchFilter";
import type { OpenInvoice, OpenLine } from "@/lib/einvoices";
import { unitLabel } from "@/lib/units";

/** Ответ по строке счёта. `skip`: на склад не идёт, но деньги за неё должны. */
interface Answer {
  productId: string | null;
  factor: number;
  skip: boolean;
  by: OpenLine["by"];
}

const SHOP_UNITS = ["հատ", "կգ", "գ", "լ", "մ"];
const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
const draftKey = (invoice: OpenInvoice) => `mp_einvoice_${invoice.supplierTin}_${invoice.number}`;

const learnKey = (invoice: OpenInvoice, line: OpenLine) => `${invoice.supplierTin}|${line.name}|${line.unit}`;

/** Начатый счёт переживает закрытие страницы: файл выберут снова, а ответы останутся. */
function loadAnswers(invoice: OpenInvoice): Answer[] {
  const fresh = invoice.lines.map((line): Answer => ({ productId: line.productId, factor: line.factor, skip: false, by: line.by }));
  try {
    const saved = JSON.parse(window.localStorage.getItem(draftKey(invoice)) ?? "") as Answer[];
    if (Array.isArray(saved) && saved.length === fresh.length) return saved.map((row, i) => (row.productId || row.skip ? row : fresh[i]!));
  } catch {
    // черновика нет
  }
  return fresh;
}

const post = async (body: FormData | object) => {
  const form = body instanceof FormData;
  const res = await fetch("/api/einvoices", { method: "POST", ...(form ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
  const data = (await res?.json().catch(() => null)) as { invoices?: OpenInvoice[]; error?: string; messageHy?: string; messageRu?: string } | null;
  return { ok: Boolean(res?.ok), online: Boolean(res), data };
};

/** Кнопка выбора файла из e-Invoicing. */
export function EInvoiceButton({ onOpen, onError }: { onOpen: (invoices: OpenInvoice[]) => void; onError: (text: string) => void }) {
  const { t, locale } = useLocale();
  const [busy, setBusy] = useState(false);
  async function read(files: FileList) {
    const form = new FormData();
    for (const file of files) form.append("file", file);
    setBusy(true);
    const { ok, online, data } = await post(form);
    setBusy(false);
    if (ok && data?.invoices) return onOpen(data.invoices);
    onError((locale === "hy" ? data?.messageHy : data?.messageRu) || t(online ? "common.error" : "error.network"));
  }
  return (
    <label className={`btn btn-ghost einvoice-open ${busy ? "busy" : ""}`}>
      <Icon name="receipts" size={18} /> {busy ? t("common.loading") : t("einv.open")}
      <input
        type="file"
        accept=".xml,text/xml,application/xml"
        multiple
        disabled={busy}
        onChange={(e: { target: HTMLInputElement }) => {
          if (e.target.files?.length) void read(e.target.files);
          e.target.value = "";
        }}
      />
    </label>
  );
}

/** Приход по счетам e-Invoicing: список счетов из файла, затем один счёт и товар к каждой его строке. */
export function EInvoicePanel({ invoices, title, note, role, products, branches, branchId, onChanged, onClose }: {
  invoices: OpenInvoice[];
  /** Счета из налоговой: свой заголовок и время обновления. У файла их нет. */
  title?: string;
  note?: ReactNode;
  role: Role;
  products: CabinetProduct[];
  branches: BranchOption[];
  branchId: string;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const ready = invoices.filter((invoice) => !invoice.problem);
  const [open, setOpen] = useState<OpenInvoice | null>(!title && ready.length === 1 && invoices.length === 1 ? ready[0]! : null);
  const [done, setDone] = useState<string[]>([]);
  /** Что показали в соседнем счёте этого же файла: второй раз не спрашиваем. */
  const [learned, setLearned] = useState<Record<string, { productId: string; factor: number }>>({});
  const taught = (invoice: OpenInvoice): OpenInvoice => ({
    ...invoice,
    lines: invoice.lines.map((line) => {
      const hit = learned[learnKey(invoice, line)];
      return hit ? { ...line, ...hit, by: "memory" as const } : line;
    }),
  });
  const why = (invoice: OpenInvoice) => {
    if (done.includes(invoice.number)) return t("einv.received");
    if (invoice.problem === "canceled" && invoice.receivedAt) return t("einv.canceledAfter").replace("{day}", day(invoice.receivedAt));
    if (invoice.problem === "received") return `${t("einv.received")} ${day(invoice.receivedAt!)}`;
    return invoice.problem ? t(`einv.${invoice.problem}`) : "";
  };

  if (open) {
    return (
      <OneInvoice
        key={open.number}
        {...{ role, products, branches, branchId, onChanged }}
        invoice={taught(open)}
        onBack={title || invoices.length > 1 ? () => setOpen(null) : onClose}
        onDone={(answers) => {
          setLearned((prev) => ({
            ...prev,
            ...Object.fromEntries(open.lines.flatMap((line, i) => (answers[i]!.productId && !answers[i]!.skip ? [[learnKey(open, line), { productId: answers[i]!.productId!, factor: answers[i]!.factor }]] : []))),
          }));
          setDone((prev) => [...prev, open.number]);
          if (title || invoices.length > 1) setOpen(null);
        }}
      />
    );
  }
  return (
    <section className="receive">
      <button type="button" className="link-btn" onClick={onClose}>
        ← {t("receive.open")}
      </button>
      <h2>
        {title ?? t("einv.inFile")}: {title ? ready.filter((invoice) => !done.includes(invoice.number)).length : invoices.length}
      </h2>
      {note}
      {invoices.length === 0 ? <div className="card empty">{t("tax.none")}</div> : null}
      <div className="table-wrap" hidden={invoices.length === 0}>
        <table className="table stack einvoice-list">
          <thead>
            <tr>
              <th>{t("delivery.supplier")}</th>
              <th>{t("einv.number")}</th>
              <th>{t("rep.day")}</th>
              <th className="num">{t("delivery.sum")}</th>
              <th aria-label={t("einv.take")} />
            </tr>
          </thead>
          <tbody>
            {invoices.map((invoice) => (
              <tr key={`${invoice.supplierTin}${invoice.number}`}>
                <td>
                  <b>{invoice.supplier}</b>
                  <div className="muted small">{t("sup.tin")} {invoice.supplierTin}</div>
                </td>
                <td data-label={t("einv.number")}>{invoice.number}</td>
                <td data-label={t("rep.day")}>{invoice.date ? day(invoice.date) : "—"}</td>
                <td data-label={t("delivery.sum")} className="num">
                  {formatAmdAmount(invoice.totalAmd)} {t("common.amd")}
                </td>
                <td className="actions">
                  {why(invoice) ? (
                    <span className={`tag ${done.includes(invoice.number) || invoice.problem === "received" ? "ok" : "warn"}`}>{why(invoice)}</span>
                  ) : (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(invoice)}>
                      {t("einv.take")}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function OneInvoice({ invoice, role, products, branches, branchId, onChanged, onBack, onDone }: {
  invoice: OpenInvoice;
  role: Role;
  products: CabinetProduct[];
  branches: BranchOption[];
  branchId: string;
  onChanged: () => Promise<void>;
  onBack: () => void;
  onDone: (answers: Answer[]) => void;
}) {
  const { t, locale } = useLocale();
  const [answers, setAnswers] = useState<Answer[]>(() => loadAnswers(invoice));
  const [active, setActive] = useState(() => Math.max(0, answers.findIndex((row) => !row.productId && !row.skip)));
  const [batchId] = useState(() => crypto.randomUUID());
  const [pay, setPay] = useState<PaidNow>({});
  const [target, setTarget] = useState(branchId);
  const [query, setQuery] = useState("");
  const [camera, setCamera] = useState(false);
  const [form, setForm] = useState<ProductForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [finished, setFinished] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const branch = branches.find((b) => b.id === target) ?? branches[0];
  const byId = new Map(products.map((p) => [p.id, p]));
  const name = (p: CabinetProduct) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  const decided = (row: Answer) => row.skip || Boolean(row.productId && byId.has(row.productId));
  const left = answers.filter((row) => !decided(row)).length;
  const goods = answers.filter((row) => row.productId && !row.skip).length;
  const line = invoice.lines[active];
  const closed = Boolean(invoice.problem) || finished > 0;

  useEffect(() => {
    if (finished) return;
    try {
      window.localStorage.setItem(draftKey(invoice), JSON.stringify(answers));
    } catch {
      // без черновика начатый счёт просто не переживёт закрытие вкладки
    }
  }, [answers]);

  const refocus = () => {
    if (!isTouch()) inputRef.current?.focus();
  };
  const patch = (index: number, values: Partial<Answer>) => setAnswers((prev) => prev.map((row, i) => (i === index ? { ...row, ...values } : row)));
  /** Товар выбран: переходим к следующей строке без товара. */
  function answer(index: number, values: Partial<Answer>) {
    setError("");
    setQuery("");
    const next = answers.map((row, i) => (i === index ? { ...row, ...values } : row));
    setAnswers(next);
    const open = [...next.keys()].filter((i) => !next[i]!.skip && !next[i]!.productId);
    setActive(open.find((i) => i > index) ?? open[0] ?? index);
    refocus();
  }

  /** Новый товар: название, единица и код ԱՏԳ уже есть в счёте, по штрихкоду могли найтись и в общей базе. */
  async function create(barcode: string) {
    if (!line) return;
    const hit = barcode ? await findBarcode(barcode) : null;
    const { factor } = answers[active]!;
    setForm({
      ...EMPTY_PRODUCT,
      barcodes: barcode,
      nameHy: hit?.nameHy || line.name,
      nameRu: hit?.nameRu || line.name,
      brand: hit?.brand ?? "",
      unit: SHOP_UNITS.includes(line.unit) ? line.unit : hit?.unit || "հատ",
      adgCode: line.adgCode || hit?.atgCode || "",
      costPriceAmd: roundMoney(line.sumAmd / roundQty(line.qty * factor)),
    });
  }

  const scan = (scanned: string) => {
    const code = plainBarcode(scanned);
    (document.activeElement as HTMLElement | null)?.blur();
    setQuery("");
    if (closed || !line || !code) return;
    const match = matchProductByBarcode(code, products);
    if (match) return answer(active, { productId: match.product.id, skip: false, by: null });
    setCamera(false);
    void create(code);
  };
  const latest = useRef({ scan, blocked: false });
  latest.current = { scan, blocked: Boolean(form) || busy };
  useEffect(() => attachScanner(window as unknown as ScanTarget, (code) => latest.current.scan(code), () => latest.current.blocked), []);

  const needle = query.trim().toLowerCase();
  const matches = needle.length < 2 ? [] : products.filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(needle)).slice(0, 8);
  const submitQuery = () => {
    const text = query.trim();
    if (products.some((p) => p.barcodes.includes(text)) || /^\d{6,}$/.test(text)) return scan(text);
    if (matches.length === 1) answer(active, { productId: matches[0]!.id, skip: false, by: null });
  };

  async function accept() {
    if (busy || left > 0 || goods === 0) return;
    setBusy(true);
    setError("");
    const { ok, online, data } = await post({
      batchId,
      branchId: branch?.id,
      supplierTin: invoice.supplierTin,
      supplierName: invoice.supplierName,
      number: invoice.number,
      date: invoice.date,
      lines: invoice.lines.map((row, i) => ({ name: row.name, unit: row.unit, qty: row.qty, sumAmd: row.sumAmd, factor: answers[i]!.factor, productId: answers[i]!.skip ? null : answers[i]!.productId })),
      ...(pay.paid ? { paid: { amountAmd: pay.paid, method: pay.payMethod ?? "cash" } } : {}),
    });
    setBusy(false);
    if (!ok && data?.error !== "already_received") return setError((locale === "hy" ? data?.messageHy : data?.messageRu) || t(online ? "common.error" : "error.network"));
    window.localStorage.removeItem(draftKey(invoice));
    setFinished(goods);
    await onChanged();
    onDone(answers);
  }

  return (
    <section className="receive einvoice">
      <button type="button" className="link-btn" onClick={onBack}>
        ← {t("einv.back")}
      </button>
      <div className="einvoice-head">
        <div className="grow">
          <h2>{invoice.supplier}</h2>
          <p className="muted">
            {t("sup.tin")} {invoice.supplierTin} · № {invoice.number}
            {invoice.date ? ` · ${day(invoice.date)}` : ""}
          </p>
        </div>
        <strong>
          {formatAmdAmount(invoice.totalAmd)} {t("common.amd")}
        </strong>
      </div>
      {finished ? <p className="banner receive-done"><b>{t("receive.done")} {finished}</b></p> : null}
      {invoice.problem ? <p className="banner warn">{t(`einv.${invoice.problem}`)}</p> : null}
      {invoice.otherBuyer && !closed ? <p className="banner warn">{t("einv.otherBuyer").replace("{tin}", invoice.buyerTin)}</p> : null}
      {closed ? null : (
        <>
          <p className="muted">{t("einv.hint")}</p>
          {camera ? <CameraScan message={line ? line.name : ""} paused={Boolean(form) || busy} onScan={scan} onClose={() => setCamera(false)} /> : null}
          <div className="receive-top">
            <div className="scanbox">
              <label className="search-box">
                <Icon name="barcode" />
                <input
                  ref={inputRef}
                  autoComplete="off"
                  placeholder={line ? `${t("einv.which")}: ${line.name}` : ""}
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
              {matches.length > 0 ? (
                <div className="scan-matches">
                  {matches.map((p) => (
                    <button key={p.id} type="button" onClick={() => answer(active, { productId: p.id, skip: false, by: null })}>
                      <b>{name(p)}</b>
                      <span className="muted small">{p.barcodes[0] ?? p.sku}</span>
                    </button>
                  ))}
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
        </>
      )}
      {error ? <p className="error" role="alert">{error}</p> : null}

      <div className="table-wrap">
        <table className="table stack receive-table einvoice-table">
          <thead>
            <tr>
              <th>{t("einv.line")}</th>
              <th>{t("einv.product")}</th>
              <th>{t("einv.factor")}</th>
              <th className="num">{t("einv.toStock")}</th>
              <th className="num">{t("products.cost")}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((row, index) => {
              const said = answers[index]!;
              const product = said.productId && !said.skip ? byId.get(said.productId) : undefined;
              const qty = roundQty(row.qty * said.factor);
              const unsure = product && said.by !== "memory" && said.factor === 1 && row.unit !== product.unit;
              return (
                <tr key={index} className={decided(said) ? (index === active && !closed ? "picked" : "") : index === active ? "unknown picked" : "unknown"} onClick={() => !closed && setActive(index)}>
                  <td>
                    <b>{row.name}</b>
                    <div className="muted small">
                      {row.qty} {row.unit} · {formatAmdAmount(row.sumAmd)} {t("common.amd")}
                      {row.adgCode ? ` · ${row.adgCode}` : ""}
                    </div>
                  </td>
                  <td data-label={t("einv.product")} className="einvoice-product">
                    {said.skip ? (
                      <span className="muted">{t("einv.skipped")}</span>
                    ) : product ? (
                      <span>
                        <b>{name(product)}</b>
                        {said.by ? <span className="muted small"> {t(said.by === "memory" ? "einv.byMemory" : "einv.byName")}</span> : null}
                      </span>
                    ) : null}
                    {closed ? null : (
                      <span className="einvoice-acts">
                        {decided(said) ? (
                          <button type="button" className="link-btn" onClick={() => { patch(index, { productId: null, skip: false, by: null }); setActive(index); refocus(); }}>
                            {t("einv.change")}
                          </button>
                        ) : (
                          <>
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => { setActive(index); if (index === active) void create(""); else refocus(); }}>
                              {t(index === active ? "receive.create" : "einv.choose")}
                            </button>
                            <button type="button" className="btn btn-ghost btn-sm" onClick={(e: any) => { e.stopPropagation(); answer(index, { skip: true, productId: null }); }}>
                              {t("einv.skip")}
                            </button>
                          </>
                        )}
                      </span>
                    )}
                  </td>
                  <td data-label={`${t("einv.factor")} ${row.unit}`} className="cost">
                    {said.skip || closed ? (said.skip ? "—" : said.factor) : <NumberInput value={said.factor} parse={parseQty} label={`${t("einv.factor")} ${row.unit}`} onCommit={(factor) => patch(index, { factor })} />}
                    {unsure && !closed ? <span className="tag warn">{t("einv.checkUnit").replace("{from}", row.unit).replace("{to}", unitLabel(product.unit, t))}</span> : null}
                  </td>
                  <td data-label={t("einv.toStock")} className="num">{product ? <b>{qty} {unitLabel(product.unit, t)}</b> : "—"}</td>
                  <td data-label={t("products.cost")} className="num">{product && qty > 0 ? `${formatAmdAmount(roundMoney(row.sumAmd / qty))} ${t("common.amd")}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {closed ? null : (
        <>
          {hasPermission(role, "payables") ? <PayNow total={invoice.totalAmd} value={pay} onChange={(next) => setPay((prev) => ({ ...prev, ...next }))} /> : null}
          <div className="receive-bar">
            <span>
              {t("receive.positions")}: <b>{goods}</b> · {t("delivery.total")}: <b>{formatAmdAmount(invoice.totalAmd)} {t("common.amd")}</b>
            </span>
            {left > 0 ? <span className="tag warn">{t("einv.left")}: {left}</span> : null}
            <button type="button" className="btn btn-primary" disabled={busy || left > 0 || goods === 0} onClick={() => void accept()}>
              {busy ? t("common.loading") : t("receive.accept")}
            </button>
          </div>
        </>
      )}

      {form ? (
        <ProductDrawer
          initial={form}
          canCost
          onClose={() => setForm(null)}
          onSaved={async (product) => {
            await onChanged();
            setForm(null);
            answer(active, { productId: product.id, skip: false, by: null });
          }}
        />
      ) : null}
    </section>
  );
}
