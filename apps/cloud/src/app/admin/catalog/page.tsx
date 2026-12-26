"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LanguageSwitcher, useLocale } from "@/components/LocaleProvider";

interface Item {
  id: string;
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  category: string;
}

export default function AdminCatalogPage() {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [csv, setCsv] = useState("barcode,nameHy,nameRu,unit,atgCode,category\n");
  const [form, setForm] = useState({ barcode: "", nameHy: "", nameRu: "", unit: "հատ", atgCode: "", category: "grocery" });

  async function load() {
    const res = await fetch("/api/admin/catalog");
    if (!res.ok) {
      router.replace("/admin/login");
      return;
    }
    const data = (await res.json()) as { items: Item[] };
    setItems(data.items);
  }

  useEffect(() => {
    void load();
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/admin/catalog", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(form),
    });
    await load();
  }

  return (
    <div className="wrap" style={{ padding: "32px 0" }}>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <h1 style={{ fontSize: 32 }}>{t("admin.catalog")}</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <Link className="btn btn-ghost" href="/admin">
            {t("common.back")}
          </Link>
          <LanguageSwitcher />
        </div>
      </div>
      <form className="card" onSubmit={(e: FormEvent) => void onSave(e)}>
        <div className="grid-2">
          <input placeholder="barcode" value={form.barcode} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, barcode: e.target.value })} />
          <input placeholder={t("products.nameHy")} value={form.nameHy} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, nameHy: e.target.value })} />
          <input placeholder={t("products.nameRu")} value={form.nameRu} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, nameRu: e.target.value })} />
          <input placeholder={t("products.adg")} value={form.atgCode} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, atgCode: e.target.value })} />
        </div>
        <button className="btn btn-primary" type="submit">
          {t("common.save")}
        </button>
      </form>
      <div className="card" style={{ marginTop: 16 }}>
        <textarea value={csv} onChange={(e: { target: HTMLTextAreaElement }) => setCsv(e.target.value)} rows={6} style={{ width: "100%" }} />
        <button
          className="btn btn-ghost"
          type="button"
          onClick={() =>
            void fetch("/api/admin/catalog", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ csv }),
            }).then(() => load())
          }
        >
          {t("admin.importCsv")}
        </button>
      </div>
      <table className="table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>barcode</th>
            <th>{t("products.nameHy")}</th>
            <th>{t("products.adg")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>{item.barcode}</td>
              <td>{locale === "hy" ? item.nameHy : item.nameRu}</td>
              <td>{item.atgCode}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
