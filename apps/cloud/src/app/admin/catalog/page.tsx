"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RETAIL_INDUSTRIES } from "@marketpro/shared";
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
  industry: string;
  defaultQuickTile: boolean;
}

interface ImportResult {
  imported: number;
  updated: number;
  skipped: number;
  errors: Array<{ line: number; field: string; message: string }>;
}

const emptyForm = {
  id: "",
  barcode: "",
  nameHy: "",
  nameRu: "",
  unit: "հատ",
  atgCode: "",
  categoryHy: "",
  categoryRu: "",
  industry: "grocery",
  defaultQuickTile: false,
};

export default function AdminCatalogPage() {
  const { t, locale } = useLocale();
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [q, setQ] = useState("");
  const [industry, setIndustry] = useState("all");
  const [form, setForm] = useState(emptyForm);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(query = q, nextIndustry = industry) {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (nextIndustry && nextIndustry !== "all") params.set("industry", nextIndustry);
    const res = await fetch(`/api/admin/catalog?${params.toString()}`);
    if (!res.ok) {
      router.replace("/admin/login");
      return;
    }
    const data = (await res.json()) as { items: Item[] };
    setItems(data.items);
  }

  useEffect(() => {
    void load("", "all");
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/admin/catalog", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...form, id: form.id || undefined, category: form.categoryHy }),
    });
    setForm(emptyForm);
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
            {t("admin.industry")}
            <select value={form.industry} onChange={(e: { target: HTMLSelectElement }) => setForm({ ...form, industry: e.target.value })}>
              {RETAIL_INDUSTRIES.map((row) => (
                <option key={row.id} value={row.id}>
                  {locale === "hy" ? row.nameHy : row.nameRu}
                </option>
              ))}
            </select>
          </label>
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
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
        <button
          className={industry === "all" ? "btn btn-primary" : "btn btn-ghost"}
          type="button"
          onClick={() => {
            setIndustry("all");
            void load(q, "all");
          }}
        >
          {t("admin.industryAll")}
        </button>
        {RETAIL_INDUSTRIES.map((row) => (
          <button
            key={row.id}
            className={industry === row.id ? "btn btn-primary" : "btn btn-ghost"}
            type="button"
            onClick={() => {
              setIndustry(row.id);
              void load(q, row.id);
            }}
          >
            {locale === "hy" ? row.nameHy : row.nameRu}
          </button>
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
            <th>{t("admin.industry")}</th>
            <th>{t("products.unit")}</th>
            <th>{t("products.quickTile")}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>{item.barcode || "—"}</td>
              <td>{locale === "hy" ? item.nameHy : item.nameRu}</td>
              <td>{item.atgCode}</td>
              <td>{item.industry}</td>
              <td>{item.unit}</td>
              <td>{item.defaultQuickTile ? "✓" : ""}</td>
              <td>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() =>
                    setForm({
                      id: item.id,
                      barcode: item.barcode,
                      nameHy: item.nameHy,
                      nameRu: item.nameRu,
                      unit: item.unit,
                      atgCode: item.atgCode,
                      categoryHy: item.categoryHy,
                      categoryRu: item.categoryRu,
                      industry: item.industry || "grocery",
                      defaultQuickTile: item.defaultQuickTile,
                    })
                  }
                >
                  {t("admin.editItem")}
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => void fetch(`/api/admin/catalog?id=${item.id}`, { method: "DELETE" }).then(() => load())}
                >
                  {t("admin.deleteItem")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
