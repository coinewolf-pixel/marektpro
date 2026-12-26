"use client";

import { FormEvent, useEffect, useState } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";

interface Product {
  id: string;
  sku: string;
  nameHy: string;
  nameRu: string;
  stockQty: number;
}

export default function StockPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [products, setProducts] = useState<Product[]>([]);
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState(1);
  const [type, setType] = useState<"receive" | "writeoff" | "inventory">("receive");
  const [note, setNote] = useState("");
  const canStock = hasPermission(role, "stock");

  async function load() {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    if (!hasPermission(me.user.role, "stock")) return;
    const data = (await fetch("/api/stock").then((r) => r.json())) as { products: Product[] };
    setProducts(data.products);
    if (data.products[0]) setProductId(data.products[0].id);
  }

  useEffect(() => {
    void load();
  }, []);

  async function onMove(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/stock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId, type, qty, note }),
    });
    await load();
  }

  async function onImport(file: File) {
    const form = new FormData();
    form.set("file", file);
    await fetch("/api/stock", { method: "POST", body: form });
    await load();
  }

  if (!canStock) return <p className="error">{t("error.forbidden")}</p>;

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.stock")}</h1>
      <form className="card" onSubmit={(e: any) => void onMove(e)}>
        <div className="grid-2">
          <label className="field">
            {t("app.products")}
            <select value={productId} onChange={(e: any) => setProductId((e.target as HTMLSelectElement).value)}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {locale === "hy" ? p.nameHy : p.nameRu}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t("stock.qty")}
            <input type="number" step="0.001" value={qty} onChange={(e: any) => setQty(Number((e.target as HTMLInputElement).value))} />
          </label>
        </div>
        <div className="paygrid">
          <button type="button" onClick={() => setType("receive")}>
            {t("stock.receive")}
          </button>
          <button type="button" onClick={() => setType("writeoff")}>
            {t("stock.writeoff")}
          </button>
          <button type="button" onClick={() => setType("inventory")}>
            {t("stock.count")}
          </button>
        </div>
        <label className="field">
          {t("stock.note")}
          <input value={note} onChange={(e: any) => setNote((e.target as HTMLInputElement).value)} />
        </label>
        <button className="btn btn-primary" type="submit">
          {t("stock.apply")} ({type === "receive" ? t("stock.receive") : type === "writeoff" ? t("stock.writeoff") : t("stock.count")})
        </button>
      </form>
      <div className="card" style={{ marginTop: 16 }}>
        <h3>{t("stock.import")}</h3>
        <input
          type="file"
          accept=".csv,.txt,.xlsx"
          onChange={(e: any) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (file) void onImport(file);
          }}
        />
      </div>
      <table className="table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>SKU</th>
            <th>{t("products.nameHy")}</th>
            <th>{t("products.stock")}</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p) => (
            <tr key={p.id}>
              <td>{p.sku}</td>
              <td>{locale === "hy" ? p.nameHy : p.nameRu}</td>
              <td>{p.stockQty}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
