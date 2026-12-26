"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { hasPermission, suggestQuickTile, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";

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
    await fetch("/api/products", {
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
    setForm(empty);
    await load();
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
  }

  const filtered = products.filter((p) =>
    `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(q.toLowerCase())
  );

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.products")}</h1>
      <input className="search" placeholder={t("products.search")} value={q} onChange={(e: { target: HTMLInputElement }) => setQ(e.target.value)} />
      {canStock ? (
        <form className="card" onSubmit={(e: FormEvent) => void onSave(e)} style={{ margin: "16px 0" }}>
          <h3>{form.id ? t("products.edit") : t("products.add")}</h3>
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
            <p className="muted">{t("products.fillFromCatalog")}. {t("products.autocomplete")}</p>
            <label className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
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
              <input type="number" value={form.dep} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, dep: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>
                <input
                  type="checkbox"
                  checked={form.isQuickTile}
                  onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, isQuickTile: e.target.checked })}
                />{" "}
                {t("products.quickTile")}
              </span>
            </label>
          </div>
          <div>
            {catalogHits.map((hit) => (
              <button
                key={`${hit.barcode}-${hit.nameHy}`}
                type="button"
                className="btn btn-ghost"
                style={{ margin: 4 }}
                onClick={() => applyCatalog(hit)}
              >
                {hit.barcode ? `${hit.barcode} · ` : ""}
                {locale === "hy" ? hit.nameHy : hit.nameRu} · {hit.atgCode}
              </button>
            ))}
          </div>
          <div className="muted">{t("products.classifier")}</div>
          <div>
            {hits.map((hit) => (
              <button
                key={hit.code}
                type="button"
                className="btn btn-ghost"
                style={{ margin: 4 }}
                onClick={() => setForm({ ...form, adgCode: hit.code })}
              >
                {hit.code} · {locale === "hy" ? hit.nameHy : hit.nameRu}
              </button>
            ))}
          </div>
          <button className="btn btn-primary" type="submit">
            {t("products.save")}
          </button>
          {form.id ? (
            <button className="btn btn-ghost" type="button" onClick={() => setForm(empty)} style={{ marginLeft: 8 }}>
              {t("products.cancel")}
            </button>
          ) : null}
        </form>
      ) : null}
      {filtered.length === 0 ? <p className="muted">{t("products.empty")}</p> : null}
      <table className="table">
        <thead>
          <tr>
            <th>{t("products.sku")}</th>
            <th>{t("products.nameHy")}</th>
            <th>{t("products.adg")}</th>
            <th>{t("products.price")}</th>
            {canCost ? <th>{t("products.cost")}</th> : null}
            {canCost ? <th>{t("products.margin")}</th> : null}
            <th>{t("products.stock")}</th>
            <th>{t("products.quickTile")}</th>
            {canStock ? <th></th> : null}
          </tr>
        </thead>
        <tbody>
          {filtered.map((p) => (
            <tr key={p.id}>
              <td>{p.sku}</td>
              <td>{locale === "hy" ? p.nameHy : p.nameRu}</td>
              <td>
                {p.adgCode} / {p.dep}
              </td>
              <td>{p.salePriceAmd}</td>
              {canCost ? <td>{p.costPriceAmd ?? "—"}</td> : null}
              {canCost ? (
                <td>
                  {p.costPriceAmd != null && p.salePriceAmd
                    ? `${Math.round(((p.salePriceAmd - p.costPriceAmd) / p.salePriceAmd) * 100)}%`
                    : "—"}
                </td>
              ) : null}
              <td>{p.stockQty}</td>
              <td>{p.isQuickTile ? "✓" : ""}</td>
              {canStock ? (
                <td>
                  <button className="btn btn-ghost" type="button" onClick={() => startEdit(p)}>
                    {t("products.edit")}
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => void fetch(`/api/products?id=${p.id}`, { method: "DELETE" }).then(() => load())}
                  >
                    {t("products.delete")}
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
