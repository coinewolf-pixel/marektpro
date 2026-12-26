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
  categoryHy: string;
  categoryRu: string;
  defaultQuickTile: boolean;
}

interface ImportResult {
  imported: number;
  updated: number;
  skipped: number;
  errors: Array<{ line: number; field: string; message: string }>;
}

export default function AdminCatalogPage() {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [q, setQ] = useState("");
  const [form, setForm] = useState({
    barcode: "",
    nameHy: "",
    nameRu: "",
    unit: "հատ",
    atgCode: "",
    categoryHy: "",
    categoryRu: "",
    defaultQuickTile: false,
  });
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(query = q) {
    const res = await fetch(`/api/admin/catalog?q=${encodeURIComponent(query)}`);
    if (!res.ok) {
      router.replace("/admin/login");
      return;
    }
    const data = (await res.json()) as { items: Item[] };
    setItems(data.items);
  }

  useEffect(() => {
    void load("");
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/admin/catalog", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...form, category: form.categoryHy }),
    });
    await load();
  }

  async function onImport(file: File) {
    setBusy(true);
    const body = new FormData();
    body.set("file", file);
    const res = await fetch("/api/admin/catalog/import", { method: "POST", body });
    const data = (await res.json()) as ImportResult;
    setResult(data);
    setBusy(false);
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
      <p className="muted">
        {t("admin.catalogCount")}: {items.length}
      </p>
      <form className="card" onSubmit={(e: FormEvent) => void onSave(e)}>
        <div className="grid-2">
          <input placeholder={t("admin.barcode")} value={form.barcode} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, barcode: e.target.value })} />
          <input placeholder={t("products.nameHy")} value={form.nameHy} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, nameHy: e.target.value })} />
          <input placeholder={t("products.nameRu")} value={form.nameRu} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, nameRu: e.target.value })} />
          <input placeholder={t("products.adg")} value={form.atgCode} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, atgCode: e.target.value })} />
          <input placeholder={t("products.unit")} value={form.unit} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, unit: e.target.value })} />
          <input placeholder={t("admin.categoryHy")} value={form.categoryHy} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, categoryHy: e.target.value })} />
          <input placeholder={t("admin.categoryRu")} value={form.categoryRu} onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, categoryRu: e.target.value })} />
          <label className="field">
            <span>
              <input
                type="checkbox"
                checked={form.defaultQuickTile}
                onChange={(e: { target: HTMLInputElement }) => setForm({ ...form, defaultQuickTile: e.target.checked })}
              />{" "}
              {t("products.quickTile")}
            </span>
          </label>
        </div>
        <button className="btn btn-primary" type="submit">
          {t("common.save")}
        </button>
      </form>
      <div className="card" style={{ marginTop: 16 }}>
        <p className="muted">{t("admin.catalogImportHint")}</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <a className="btn btn-ghost" href="/api/admin/catalog/import">
            {t("admin.downloadTemplate")}
          </a>
          <label className="btn btn-primary">
            {busy ? t("common.loading") : t("admin.importCatalog")}
            <input
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              hidden
              onChange={(e: { target: HTMLInputElement }) => {
                const file = e.target.files?.[0];
                if (file) void onImport(file);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        {result ? (
          <p>
            {t("admin.importResult")}: {result.imported} · {t("admin.importUpdated")}: {result.updated} · {t("admin.importErrors")}:{" "}
            {result.errors.length}
          </p>
        ) : null}
        {result?.errors.slice(0, 12).map((err) => (
          <div key={`${err.line}-${err.field}`} className="error">
            {err.line}: {err.field} · {err.message}
          </div>
        ))}
      </div>
      <input
        className="search"
        style={{ marginTop: 16 }}
        placeholder={t("products.search")}
        value={q}
        onChange={(e: { target: HTMLInputElement }) => {
          setQ(e.target.value);
          void load(e.target.value);
        }}
      />
      <table className="table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>{t("admin.barcode")}</th>
            <th>{t("products.nameHy")}</th>
            <th>{t("products.adg")}</th>
            <th>{t("products.unit")}</th>
            <th>{t("products.quickTile")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>{item.barcode || "—"}</td>
              <td>{locale === "hy" ? item.nameHy : item.nameRu}</td>
              <td>{item.atgCode}</td>
              <td>{item.unit}</td>
              <td>{item.defaultQuickTile ? "✓" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
