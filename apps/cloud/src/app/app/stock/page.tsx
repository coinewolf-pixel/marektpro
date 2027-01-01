"use client";

import { useAutoRefresh } from "@/components/useAutoRefresh";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { hasPermission, searchGoods, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { unitLabel } from "@/lib/units";
import { Icon } from "@/components/Icon";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import type { CabinetProduct as Product } from "@/components/ProductDrawer";
import { ImportCodes } from "@/components/ImportCodes";
import { ImportUnknown } from "@/components/ImportUnknown";
import type { CodelessRow, LineCodes } from "@/lib/product-import";
import { CountPanel } from "@/components/CountPanel";
import { DeliveryLog } from "@/components/DeliveryLog";
import { ExpiryPanel } from "@/components/ExpiryPanel";
import { OrderPanel } from "@/components/OrderPanel";
import { ReceivePanel } from "@/components/ReceivePanel";
import { SectionList, SectionRow, useSections } from "@/components/Sections";
import { BranchFilter, branchQuery, readStoredBranch, type BranchOption } from "@/components/BranchFilter";

const MODES = { scan: "receive.open", log: "delivery.log", expiry: "exp.title", order: "ord.title", count: "count.title", list: "stock.listTab" } as const;

export default function StockPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [products, setProducts] = useState<Product[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState(1);
  const [type, setType] = useState<"receive" | "writeoff" | "inventory">("receive");
  const [note, setNote] = useState("");
  const [branchId, setBranchId] = useState("all");
  const [fromBranchId, setFromBranchId] = useState("");
  const [toBranchId, setToBranchId] = useState("");
  const [message, setMessage] = useState("");
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"move" | "transfer" | "import">("move");
  const [mode, setMode] = useState<keyof typeof MODES>("scan");
  const [loaded, setLoaded] = useState(false);
  const [codeless, setCodeless] = useState<{ file: File; rows: CodelessRow[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [nameless, setNameless] = useState<{ unknown?: string[]; later?: string[] } | null>(null);
  const canStock = hasPermission(role, "stock");

  useEffect(() => {
    setBranchId(readStoredBranch());
    // кнопка «Загрузить Excel» на странице товаров
    if (window.location.hash === "#import") {
      setMode("list");
      setTab("import");
    }
    // со сводки сразу в нужный раздел
    const asked = window.location.hash.slice(1);
    if (asked === "expiry" || asked === "order") setMode(asked);
  }, []);

  async function load() {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    if (!hasPermission(me.user.role, "stock")) return setLoaded(true);
    const data = (await fetch(`/api/stock${branchQuery(branchId)}`).then((r) => r.json())) as {
      products: Product[];
      branches: BranchOption[];
    };
    setProducts(data.products);
    setLoaded(true);
    setBranches(data.branches ?? []);
    setProductId((current) => (current && data.products.some((p) => p.id === current) ? current : (data.products[0]?.id ?? "")));
    if (data.branches?.[0] && !fromBranchId) setFromBranchId(data.branches[0].id);
    if (data.branches?.[1] && !toBranchId) setToBranchId(data.branches[1].id);
    else if (data.branches?.[0] && !toBranchId) setToBranchId(data.branches[0].id);
  }

  useEffect(() => {
    void load();
  }, [branchId]);
  useAutoRefresh(load);

  async function onMove(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    const res = await fetch("/api/stock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId, type, qty, note, branchId: branchId === "all" ? undefined : branchId }),
    }).catch(() => null);
    setMessage(res?.ok ? t("stock.saved") : t("common.error"));
    await load();
  }

  async function onTransfer(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    if (!fromBranchId || !toBranchId || fromBranchId === toBranchId) {
      setMessage(t("error.sameBranch"));
      return;
    }
    const res = await fetch("/api/stock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "transfer", productId, qty, note, fromBranchId, toBranchId }),
    });
    const body = (await res.json()) as { error?: string; messageHy?: string; messageRu?: string };
    if (!res.ok) {
      setMessage(
        (locale === "hy" ? body.messageHy : body.messageRu) ||
          (body.error === "insufficient_stock" ? t("error.insufficientStock") : t("common.error")),
      );
      return;
    }
    setMessage(t("stock.transferOk"));
    await load();
  }

  async function onImport(file: File, codes?: LineCodes) {
    const form = new FormData();
    form.set("file", file);
    if (codes) form.set("codes", JSON.stringify(codes));
    setImporting(true);
    setMessage("");
    setNameless(null);
    if (branchId !== "all") form.set("branchId", branchId);
    type Answer = {
      needCode?: CodelessRow[];
      imported?: number;
      searching?: number;
      unknown?: string[];
      later?: string[];
      errorCount?: number;
      errors?: Array<{ line: number; reason: string }>;
    } | null;
    let result: Answer = null;
    // названия ищутся по штрихкодам частями: пока ищутся, присылаем тот же файл ещё раз
    do {
      const res = await fetch("/api/stock", { method: "POST", body: form }).catch(() => null);
      if (!res) {
        setImporting(false);
        setMessage(t("error.network"));
        return;
      }
      result = (await res.json().catch(() => null)) as Answer;
      if (result?.searching) setMessage(`${t("import.searching")} ${result.searching}`);
    } while (result?.searching);
    setMessage("");
    setImporting(false);
    setCodeless(result?.needCode?.length ? { file, rows: result.needCode } : null);
    if (result?.needCode?.length) return;
    if (result && (result.errorCount ?? 0) > 0) {
      const lines = (result.errors ?? [])
        .slice(0, 10)
        .map((e) => `${t("stock.importLine")} ${e.line}: ${t(`stock.importReason.${e.reason}` as "stock.import")}`);
      setMessage(`${t("stock.importFailed")} ${result.errorCount}. ${lines.join("; ")}`);
    } else if (result && typeof result.imported === "number") {
      setMessage(`${t("stock.importDone")} ${result.imported}`);
      if (result.unknown?.length || result.later?.length) setNameless({ unknown: result.unknown, later: result.later });
    } else {
      setMessage(t("error.forbidden"));
    }
    await load();
  }

  const { sections, pick, goods, choose, key } = useSections(products);
  const shown = searchGoods(q, goods);
  const rows = useMoreRows(shown, `${key}/${q}`);

  if (!loaded && !canStock) return <p className="muted">{t("common.loading")}</p>;
  if (!canStock) return <p className="error">{t("error.forbidden")}</p>;

  const label = (p: Product) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  // в списке выбора найденное поиском и уже выбранный товар: тысячи пунктов телефон не потянет
  const picked = products.find((p) => p.id === productId);
  const found = shown.slice(0, 200);
  const choices = picked && !found.includes(picked) ? [picked, ...found] : found;
  const productField = (
    <label className="field">
      {t("app.products")}
      <select value={productId} onChange={(e: { target: HTMLSelectElement }) => setProductId(e.target.value)}>
        {choices.map((p) => (
          <option key={p.id} value={p.id}>
            {label(p)} · {p.sku}
          </option>
        ))}
      </select>
    </label>
  );
  const qtyField = (
    <label className="field">
      {t("stock.qty")}
      <input
        type="number"
        inputMode="decimal"
        step="0.001"
        value={qty}
        onChange={(e: { target: HTMLInputElement }) => setQty(Number(e.target.value))}
      />
    </label>
  );
  const noteField = (
    <label className="field">
      {t("stock.note")}
      <input value={note} onChange={(e: { target: HTMLInputElement }) => setNote(e.target.value)} />
    </label>
  );
  const branchSelect = (value: string, set: (id: string) => void, title: string) => (
    <label className="field">
      {title}
      <select value={value} onChange={(e: { target: HTMLSelectElement }) => set(e.target.value)}>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name} · {b.publicId}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.stock")}</h1>
        <div className="filters">
          <BranchFilter value={branchId} onChange={setBranchId} />
        </div>
      </div>
      <div className="segmented stock-mode" role="tablist">
        {(Object.keys(MODES) as Array<keyof typeof MODES>).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id} className={mode === id ? "active" : ""} onClick={() => setMode(id)}>
            {t(MODES[id])}
          </button>
        ))}
      </div>
      {mode === "scan" ? (
        loaded ? <ReceivePanel role={role} products={products} branches={branches} branchId={branchId} onChanged={load} /> : null
      ) : mode === "log" ? (
        <DeliveryLog branchId={branchId} onChanged={load} />
      ) : mode === "expiry" ? (
        <ExpiryPanel role={role} products={products} branches={branches} branchId={branchId} onChanged={load} />
      ) : mode === "order" ? (
        <OrderPanel role={role} branchId={branchId} />
      ) : mode === "count" ? (
        <CountPanel role={role} branches={branches} branchId={branchId} onChanged={load} />
      ) : (
      <>
      {message ? <p className="banner">{message}</p> : null}
      {nameless ? (
        <div className="banner warn">
          <ImportUnknown {...nameless} />
        </div>
      ) : null}
      {codeless ? (
        <ImportCodes key={codeless.file.name + codeless.rows.length} rows={codeless.rows} busy={importing} onSubmit={(codes) => void onImport(codeless.file, codes)} onCancel={() => setCodeless(null)} />
      ) : null}
      <div className="split">
        <section>
          <label className="search-box">
            <Icon name="search" />
            <input
              placeholder={t("products.search")}
              aria-label={t("products.search")}
              value={q}
              onChange={(e: { target: HTMLInputElement }) => setQ(e.target.value)}
            />
          </label>
          <div className="with-sections">
          <SectionList sections={sections} pick={pick} total={products.length} onPick={choose} />
          <div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("products.name")}</th>
                  <th className="num">{t("products.stock")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.visible.map((p, index) => (
                  <Fragment key={p.id}>
                  {q.trim() ? null : <SectionRow product={p} before={rows.visible[index - 1]} pick={pick} sections={sections} columns={2} />}
                  <tr className={p.id === productId ? "picked" : ""} onClick={() => setProductId(p.id)}>
                    <td>
                      <b>{label(p)}</b>
                      <div className="muted small">{[p.brand, p.sku, p.barcodes[0]].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="num">
                      <span className={p.stockQty <= 0 ? "tag bad" : p.stockQty <= (p.minStockQty ?? 0) ? "tag warn" : "tag"}>
                        {p.stockQty} {unitLabel(p.unit, t)}
                      </span>
                    </td>
                  </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <MoreButton left={rows.left} onClick={rows.more} />
          </div>
          </div>
        </section>

        <aside className="card sticky">
          <div className="segmented" role="tablist">
            {(["move", ...(branches.length > 1 ? ["transfer"] : []), "import"] as Array<"move" | "transfer" | "import">).map((id) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
                {id === "move" ? t("stock.move") : id === "transfer" ? t("branch.transfer") : t("stock.tabImport")}
              </button>
            ))}
          </div>
          {tab === "move" ? (
            <form onSubmit={(e: FormEvent) => void onMove(e)}>
              {productField}
              <div className="methods">
                {(["receive", "writeoff", "inventory"] as const).map((id) => (
                  <button key={id} type="button" className={type === id ? "active" : ""} aria-pressed={type === id} onClick={() => setType(id)}>
                    {id === "receive" ? t("stock.receive") : id === "writeoff" ? t("stock.writeoff") : t("stock.count")}
                  </button>
                ))}
              </div>
              {qtyField}
              {noteField}
              <button className="btn btn-primary btn-wide" type="submit" disabled={!productId}>
                {t("stock.apply")}
              </button>
            </form>
          ) : tab === "transfer" ? (
            <form onSubmit={(e: FormEvent) => void onTransfer(e)}>
              {productField}
              {branchSelect(fromBranchId, setFromBranchId, t("branch.from"))}
              {branchSelect(toBranchId, setToBranchId, t("branch.to"))}
              {qtyField}
              {noteField}
              <button className="btn btn-primary btn-wide" type="submit" disabled={!productId}>
                {t("stock.transferApply")}
              </button>
            </form>
          ) : (
            <label className="dropfile">
              <Icon name="stock" size={28} />
              <b>{t("stock.import")}</b>
              <span className="muted small">{t("stock.importHint")}</span>
              <input
                type="file"
                accept=".csv,.tsv,.txt,.xlsx"
                disabled={importing}
                onChange={(e: { target: HTMLInputElement }) => {
                  const file = e.target.files?.[0];
                  if (file) void onImport(file);
                  e.target.value = "";
                }}
              />
            </label>
          )}
        </aside>
      </div>
      </>
      )}
    </div>
  );
}
