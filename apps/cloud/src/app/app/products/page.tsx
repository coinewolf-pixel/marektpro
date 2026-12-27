"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { formatAmdAmount, hasPermission, suggestQuickTile, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { ConfirmButton } from "@/components/ConfirmButton";
import { unitLabel } from "@/lib/units";
import { Icon } from "@/components/Icon";

interface Product {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  adgCode: string;
  dep: number;
  unit: string;
  salePriceAmd: number;
  costPriceAmd?: number | null;
  stockQty: number;
  minStockQty: number;
  barcodes: string[];
  weightPlu?: string | null;
  isQuickTile?: boolean;
}

interface CatalogHit {
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  defaultQuickTile?: boolean;
}

const empty = {
  id: "",
  sku: "",
  nameHy: "",
  nameRu: "",
  adgCode: "",
  dep: 1,
  unit: "հատ",
  salePriceAmd: 0,
  costPriceAmd: 0,
  minStockQty: 0,
  barcodes: "",
  weightPlu: "",
  isQuickTile: false,
};

export default function ProductsPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [products, setProducts] = useState<Product[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [q, setQ] = useState("");
  const [form, setForm] = useState(empty);
  const [hits, setHits] = useState<Array<{ code: string; nameHy: string; nameRu: string }>>([]);
  const [catalogHits, setCatalogHits] = useState<CatalogHit[]>([]);
  const [searchAllVerticals, setSearchAllVerticals] = useState(false);
  const catalogSearchSeq = useRef(0);
  const canStock = hasPermission(role, "stock");
  const canCost = hasPermission(role, "cost_view");

  async function load() {
    const meRes = await fetch("/api/auth/me");
    if (!meRes.ok) {
      window.location.href = "/login";
      return;
    }
    const me = (await meRes.json()) as { user?: { role: Role } };
    if (!me.user) {
      window.location.href = "/login";
      return;
    }
    setRole(me.user.role);
    const data = (await fetch("/api/products").then((r) => r.json())) as { products: Product[] };
    setProducts(data.products ?? []);
    setLoaded(true);
  }

  useEffect(() => {
    void load();
  }, []);

  async function searchClassifier(value: string) {
    const data = (await fetch(`/api/classifiers?q=${encodeURIComponent(value)}`).then((r) => r.json())) as {
      items: Array<{ code: string; nameHy: string; nameRu: string }>;
    };
    setHits(data.items);
  }

  async function searchCatalog(value: string) {
    const seq = ++catalogSearchSeq.current;
    if (value.trim().length < 2) {
      setCatalogHits([]);
      return;
    }
    const barcodeLike = /^\d{8,14}$/.test(value.trim());
    const all = searchAllVerticals ? "&all=1" : "";
    const url = barcodeLike
      ? `/api/catalog/lookup?barcode=${encodeURIComponent(value.trim())}`
      : `/api/catalog/search?q=${encodeURIComponent(value.trim())}${all}`;
    const data = (await fetch(url).then((r) => r.json())) as { items?: CatalogHit[]; item?: CatalogHit | null };
    if (seq !== catalogSearchSeq.current) return;
    setCatalogHits(data.items ?? (data.item ? [data.item] : []));
  }

  function applyCatalog(item: CatalogHit) {
    const barcodes = item.barcode ? [item.barcode] : [];
    setForm((prev) => ({
      ...prev,
      nameHy: item.nameHy,
      nameRu: item.nameRu,
      unit: item.unit || prev.unit,
      adgCode: item.atgCode,
      sku: prev.sku || item.barcode || item.nameHy,
      barcodes: item.barcode || prev.barcodes,
      isQuickTile: item.defaultQuickTile ?? suggestQuickTile(barcodes),
    }));
    setCatalogHits([]);
  }

  async function onSave(event: FormEvent) {
    event.preventDefault();
    const barcodes = form.barcodes.split(/[,\s]+/).filter(Boolean);
    setSaveError("");
    const res = await fetch("/api/products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...form,
        id: form.id || undefined,
        barcodes,
        weightPlu: form.weightPlu || null,
        isQuickTile: form.isQuickTile,
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { messageHy?: string; messageRu?: string; error?: string };
      setSaveError((locale === "hy" ? body.messageHy : body.messageRu) || body.error || t("common.error"));
      return;
    }
    closeForm();
    await load();
  }

  function closeForm() {
    setEditing(false);
    setForm(empty);
    setHits([]);
    setCatalogHits([]);
    setSaveError("");
  }

  function startEdit(product: Product) {
    setForm({
      id: product.id,
      sku: product.sku,
      nameHy: product.nameHy,
      nameRu: product.nameRu,
      adgCode: product.adgCode,
      dep: product.dep,
      unit: product.unit,
      salePriceAmd: product.salePriceAmd,
      costPriceAmd: product.costPriceAmd ?? 0,
      minStockQty: product.minStockQty,
      barcodes: product.barcodes.join(", "),
      weightPlu: product.weightPlu ?? "",
      isQuickTile: Boolean(product.isQuickTile),
    });
    setEditing(true);
  }

  const filtered = products.filter((p) => `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(q.toLowerCase()));

  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  const stockTag = (p: Product) => (p.stockQty <= 0 ? "tag bad" : p.stockQty <= p.minStockQty ? "tag warn" : "tag");

  return (
    <div className="page">
      <div className="page-head">
        <h1>
          {t("app.products")} <span className="count">{products.length}</span>
        </h1>
        {canStock ? (
          <button className="btn btn-primary" type="button" onClick={() => setEditing(true)}>
            <Icon name="plus" size={18} /> {t("products.add")}
          </button>
        ) : null}
      </div>
      <label className="search-box">
        <Icon name="search" />
        <input
          placeholder={t("products.search")}
          aria-label={t("products.search")}
          value={q}
          onChange={(e: { target: HTMLInputElement }) => setQ(e.target.value)}
        />
      </label>

      {loaded && filtered.length === 0 ? <div className="card empty">{q ? t("products.notFound") : t("products.empty")}</div> : null}
      {filtered.length > 0 ? (
        <div className="table-wrap">
          <table className="table stack">
            <thead>
              <tr>
                <th>{t("products.name")}</th>
                <th>{t("products.adg")}</th>
                <th className="num">{t("products.price")}</th>
                {canCost ? <th className="num">{t("products.cost")}</th> : null}
                {canCost ? <th className="num">{t("products.margin")}</th> : null}
                <th className="num">{t("products.stock")}</th>
                {canStock ? <th aria-label={t("products.edit")} /> : null}
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id}>
                  <td data-label={t("products.name")}>
                    <b>{(locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy}</b>
                    <div className="muted small">
                      {p.sku}
                      {p.barcodes[0] ? ` · ${p.barcodes[0]}` : ""}
                      {p.isQuickTile ? ` · ★` : ""}
                    </div>
                  </td>
                  <td data-label={t("products.adg")}>
                    {p.adgCode} / {p.dep}
                  </td>
                  <td data-label={t("products.price")} className="num strong">
                    {money(p.salePriceAmd)}
                  </td>
                  {canCost ? (
                    <td data-label={t("products.cost")} className="num">
                      {p.costPriceAmd != null ? money(p.costPriceAmd) : "—"}
                    </td>
                  ) : null}
                  {canCost ? (
                    <td data-label={t("products.margin")} className="num">
                      {p.costPriceAmd != null && p.salePriceAmd ? `${Math.round(((p.salePriceAmd - p.costPriceAmd) / p.salePriceAmd) * 100)}%` : "—"}
                    </td>
                  ) : null}
                  <td data-label={t("products.stock")} className="num">
                    <span
                      className={stockTag(p)}
                      title={p.stockQty <= 0 ? t("products.outOfStock") : p.stockQty <= p.minStockQty ? t("products.low") : undefined}
                    >
                      {p.stockQty} {unitLabel(p.unit, t)}
                    </span>
                  </td>
                  {canStock ? (
                    <td className="actions">
                      <button
                        className="icon-btn"
                        type="button"
                        aria-label={t("products.edit")}
                        title={t("products.edit")}
                        onClick={() => startEdit(p)}
                      >
                        <Icon name="edit" size={18} />
                      </button>
                      <ConfirmButton
                        label={t("products.delete")}
                        onConfirm={() => void fetch(`/api/products?id=${p.id}`, { method: "DELETE" }).then(() => load())}
                      >
                        <Icon name="trash" size={18} />
                      </ConfirmButton>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {canStock && editing ? (
        <div className="drawer-back" onClick={closeForm}>
          <form className="drawer" onClick={(e: any) => e.stopPropagation()} onSubmit={(e: FormEvent) => void onSave(e)}>
            <header>
              <h2>{form.id ? t("products.edit") : t("products.add")}</h2>
              <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={closeForm}>
                <Icon name="close" />
              </button>
            </header>
            <div className="drawer-body">
              <div className="grid-2">
                <label className="field">
                  {t("products.sku")}
                  <input value={form.sku} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, sku: e.target.value })} required />
                </label>
                <label className="field">
                  {t("products.unit")}
                  <select value={form.unit} onChange={(e: { target: HTMLSelectElement }) => setForm({ ...form, unit: e.target.value })}>
                    <option value="հատ">{t("unit.pcs")}</option>
                    <option value="կգ">{t("unit.kg")}</option>
                    <option value="գ">{t("unit.g")}</option>
                    <option value="լ">{t("unit.l")}</option>
                    <option value="մ">{t("unit.m")}</option>
                  </select>
                </label>
                <label className="field">
                  {t("products.nameHy")}
                  <input
                    value={form.nameHy}
                    onChange={(e: { target: HTMLInputElement }) => {
                      const value = e.target.value;
                      setForm({ ...form, nameHy: value });
                      void searchCatalog(value);
                    }}
                    required
                  />
                </label>
                <label className="field">
                  {t("products.nameRu")}
                  <input
                    value={form.nameRu}
                    onChange={(e: { target: HTMLInputElement }) => {
                      const value = e.target.value;
                      setForm({ ...form, nameRu: value });
                      void searchCatalog(value);
                    }}
                    required
                  />
                </label>
                <label className="field">
                  {t("products.price")}
                  <input
                    type="number"
                    value={form.salePriceAmd}
                    onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, salePriceAmd: Number(e.target.value) })}
                  />
                </label>
                {canCost ? (
                  <label className="field">
                    {t("products.cost")}
                    <input
                      type="number"
                      value={form.costPriceAmd}
                      onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, costPriceAmd: Number(e.target.value) })}
                    />
                  </label>
                ) : null}
                <label className="field">
                  {t("products.barcodes")}
                  <input
                    value={form.barcodes}
                    onChange={(e: { target: HTMLInputElement }) => {
                      const value = e.target.value;
                      const barcodes = value.split(/[,\s]+/).filter(Boolean);
                      setForm({
                        ...form,
                        barcodes: value,
                        isQuickTile: form.id ? form.isQuickTile : suggestQuickTile(barcodes),
                      });
                      void searchCatalog(barcodes[0] ?? value);
                    }}
                  />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={searchAllVerticals}
                    onChange={(e: { target: HTMLInputElement }) => setSearchAllVerticals(e.target.checked)}
                  />
                  {t("products.searchAllVerticals")}
                </label>
                <label className="field">
                  {t("products.plu")}
                  <input value={form.weightPlu} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, weightPlu: e.target.value })} />
                </label>
                <label className="field">
                  {t("products.adg")}
                  <input
                    value={form.adgCode}
                    onChange={(e: { target: HTMLInputElement }) => {
                      const value = e.target.value;
                      setForm({ ...form, adgCode: value });
                      void searchClassifier(value);
                    }}
                  />
                </label>
                <label className="field">
                  {t("products.dep")}
                  <input
                    type="number"
                    value={form.dep}
                    onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, dep: Number(e.target.value) })}
                  />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={form.isQuickTile}
                    onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, isQuickTile: e.target.checked })}
                  />
                  {t("products.quickTile")}
                </label>
              </div>
              {catalogHits.length > 0 ? (
                <div className="hits">
                  <span className="muted small">{t("products.fillFromCatalog")}</span>
                  {catalogHits.map((hit) => (
                    <button key={`${hit.barcode}-${hit.nameHy}`} type="button" onClick={() => applyCatalog(hit)}>
                      <b>{locale === "hy" ? hit.nameHy : hit.nameRu}</b>
                      <span className="muted small">
                        {hit.barcode ? `${hit.barcode} · ` : ""}
                        {hit.atgCode}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
              {hits.length > 0 ? (
                <div className="hits">
                  <span className="muted small">{t("products.classifier")}</span>
                  {hits.map((hit) => (
                    <button
                      key={hit.code}
                      type="button"
                      onClick={() => {
                        setForm({ ...form, adgCode: hit.code });
                        setHits([]);
                      }}
                    >
                      <b>{hit.code}</b>
                      <span className="muted small">{locale === "hy" ? hit.nameHy : hit.nameRu}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <footer>
              {saveError ? <p className="error">{saveError}</p> : null}
              <button className="btn btn-ghost" type="button" onClick={closeForm}>
                {t("products.cancel")}
              </button>
              <button className="btn btn-primary" type="submit">
                {t("products.save")}
              </button>
            </footer>
          </form>
        </div>
      ) : null}
    </div>
  );
}
