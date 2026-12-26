"use client";

import { FormEvent, useEffect, useState } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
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
}

const empty = {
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
};

export default function ProductsPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [products, setProducts] = useState<Product[]>([]);
  const [q, setQ] = useState("");
  const [form, setForm] = useState(empty);
  const [hits, setHits] = useState<Array<{ code: string; nameHy: string; nameRu: string }>>([]);
  const canStock = hasPermission(role, "stock");
  const canCost = hasPermission(role, "cost_view");

  async function load() {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    const data = (await fetch("/api/products").then((r) => r.json())) as { products: Product[] };
    setProducts(data.products);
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

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...form,
        barcodes: form.barcodes.split(/[,\s]+/).filter(Boolean),
        weightPlu: form.weightPlu || null,
      }),
    });
    setForm(empty);
    await load();
  }

  const filtered = products.filter((p) =>
    `${p.sku} ${p.nameHy} ${p.nameRu} ${p.barcodes.join(" ")}`.toLowerCase().includes(q.toLowerCase())
  );

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.products")}</h1>
      <input className="search" placeholder={t("products.search")} value={q} onChange={(e: any) => setQ((e.target as HTMLInputElement).value)} />
      {canStock ? (
        <form className="card" onSubmit={(e: any) => void onSave(e)} style={{ margin: "16px 0" }}>
          <h3>{t("products.add")}</h3>
          <div className="grid-2">
            <label className="field">
              {t("products.sku")}
              <input value={form.sku} onChange={(e: any) => setForm({ ...form, sku: (e.target as HTMLInputElement).value })} required />
            </label>
            <label className="field">
              {t("products.unit")}
              <select value={form.unit} onChange={(e: any) => setForm({ ...form, unit: (e.target as HTMLSelectElement).value })}>
                <option value="հատ">{t("unit.pcs")}</option>
                <option value="կգ">{t("unit.kg")}</option>
                <option value="գ">{t("unit.g")}</option>
                <option value="լ">{t("unit.l")}</option>
                <option value="մ">{t("unit.m")}</option>
              </select>
            </label>
            <label className="field">
              {t("products.nameHy")}
              <input value={form.nameHy} onChange={(e: any) => setForm({ ...form, nameHy: (e.target as HTMLInputElement).value })} required />
            </label>
            <label className="field">
              {t("products.nameRu")}
              <input value={form.nameRu} onChange={(e: any) => setForm({ ...form, nameRu: (e.target as HTMLInputElement).value })} required />
            </label>
            <label className="field">
              {t("products.price")}
              <input
                type="number"
                value={form.salePriceAmd}
                onChange={(e: any) => setForm({ ...form, salePriceAmd: Number((e.target as HTMLInputElement).value) })}
              />
            </label>
            {canCost ? (
              <label className="field">
                {t("products.cost")}
                <input
                  type="number"
                  value={form.costPriceAmd}
                  onChange={(e: any) => setForm({ ...form, costPriceAmd: Number((e.target as HTMLInputElement).value) })}
                />
              </label>
            ) : null}
            <label className="field">
              {t("products.barcodes")}
              <input
                value={form.barcodes}
                onChange={(e: any) => {
                  const value = (e.target as HTMLInputElement).value;
                  setForm({ ...form, barcodes: value });
                  const barcode = value.split(/[,\s]+/).filter(Boolean)[0];
                  if (barcode && barcode.length >= 8) {
                    void fetch(`/api/catalog/lookup?barcode=${encodeURIComponent(barcode)}`)
                      .then((r) => r.json())
                      .then((data: { item?: { nameHy: string; nameRu: string; unit: string; atgCode: string } | null }) => {
                        if (!data.item) return;
                        setForm((prev) => ({
                          ...prev,
                          nameHy: prev.nameHy || data.item!.nameHy,
                          nameRu: prev.nameRu || data.item!.nameRu,
                          unit: data.item!.unit || prev.unit,
                          adgCode: prev.adgCode || data.item!.atgCode,
                          sku: prev.sku || barcode,
                        }));
                      });
                  }
                }}
              />
            </label>
            <p className="muted">{t("products.fillFromCatalog")}</p>
            <label className="field">
              {t("products.plu")}
              <input value={form.weightPlu} onChange={(e: any) => setForm({ ...form, weightPlu: (e.target as HTMLInputElement).value })} />
            </label>
            <label className="field">
              {t("products.adg")}
              <input
                value={form.adgCode}
                onChange={(e: any) => {
                  const value = (e.target as HTMLInputElement).value;
                  setForm({ ...form, adgCode: value });
                  void searchClassifier(value);
                }}
              />
            </label>
            <label className="field">
              {t("products.dep")}
              <input type="number" value={form.dep} onChange={(e: any) => setForm({ ...form, dep: Number((e.target as HTMLInputElement).value) })} />
            </label>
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
        </form>
      ) : null}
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
              {canStock ? (
                <td>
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
