"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { RETAIL_INDUSTRIES, formatAmdAmount } from "@marketpro/shared";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { GoodsUpload } from "@/components/admin/GoodsUpload";
import { useAdminData } from "@/components/admin/useAdminData";
import { useLocale } from "@/components/LocaleProvider";
import { unitLabel } from "@/lib/units";

interface Item {
  id: string;
  barcode: string;
  nameHy: string;
  nameRu: string;
  unit: string;
  atgCode: string;
  categoryHy: string;
  categoryRu: string;
  industry: string;
  defaultQuickTile: boolean;
}

const NEW_ITEM: Item = {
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
  const { stores, error, reload, api } = useAdminData();
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState("");
  const [industry, setIndustry] = useState("all");
  const [sort, setSort] = useState<"name" | "new">("name");
  const [form, setForm] = useState<Item | null>(null);
  const [codes, setCodes] = useState<Array<{ code: string; nameHy: string; nameRu: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState("");
  const [saveError, setSaveError] = useState("");
  const seq = useRef(0);

  const load = useCallback(
    async (offset = 0) => {
      const mine = ++seq.current;
      const params = new URLSearchParams({ q, industry, sort, offset: String(offset) });
      try {
        const data = await api<{ items: Item[]; total: number }>(`/api/admin/catalog?${params}`);
        if (mine !== seq.current) return;
        setItems((prev) => (offset ? [...prev, ...data.items] : data.items));
        setTotal(data.total);
        setListError("");
      } catch (err) {
        setListError((err as Error).message);
      } finally {
        setLoaded(true);
      }
    },
    [api, industry, q, sort]
  );

  // поиск ждёт паузу в наборе, чтобы не спрашивать сервер на каждую букву
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function searchCodes(value: string) {
    const data = await fetch(`/api/admin/classifiers?q=${encodeURIComponent(value)}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .catch(() => ({ items: [] }));
    setCodes(data.items);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    setSaveError("");
    try {
      const { id, ...rest } = form;
      await api("/api/admin/catalog", { ...rest, ...(id ? { id } : {}), barcode: form.barcode.trim(), category: form.categoryHy });
      setForm(null);
      await load();
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await api(`/api/admin/catalog?id=${id}`, undefined, "DELETE");
      setItems((prev) => prev.filter((item) => item.id !== id));
      setTotal((n) => n - 1);
    } catch (err) {
      setListError((err as Error).message);
    }
  }

  if (!stores) return <p className={error ? "error" : "muted"}>{error || t("common.loading")}</p>;

  const industryName = (id: string) => {
    const row = RETAIL_INDUSTRIES.find((x) => x.id === id);
    return row ? (locale === "hy" ? row.nameHy : row.nameRu) : id;
  };
  const text = (key: "barcode" | "nameHy" | "nameRu" | "categoryHy" | "categoryRu", label: string, required = false) => (
    <label className="field">
      {label}
      <input required={required} value={form![key]} onChange={(e: any) => setForm({ ...form!, [key]: e.target.value })} />
    </label>
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>
          {t("admin.base")} <span className="count">{formatAmdAmount(total)}</span>
        </h1>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setForm(NEW_ITEM);
            setCodes([]);
            setSaveError("");
          }}
        >
          <Icon name="plus" size={18} /> {t("products.add")}
        </button>
      </div>
      <GoodsUpload
        stores={stores}
        api={api}
        onDone={async () => {
          await Promise.all([load(), reload()]);
        }}
      />

      <h2>{t("admin.baseList")}</h2>
      <div className="base-filters">
        <label className="search-box">
          <Icon name="search" />
          <input placeholder={t("admin.searchBase")} aria-label={t("admin.searchBase")} value={q} onChange={(e: any) => setQ(e.target.value)} />
        </label>
        <select aria-label={t("admin.industry")} value={industry} onChange={(e: any) => setIndustry(e.target.value)}>
          <option value="all">{t("admin.industryAll")}</option>
          {RETAIL_INDUSTRIES.map((row) => (
            <option key={row.id} value={row.id}>
              {industryName(row.id)}
            </option>
          ))}
        </select>
        <select aria-label={t("admin.sort")} value={sort} onChange={(e: any) => setSort(e.target.value)}>
          <option value="name">{t("admin.sortName")}</option>
          <option value="new">{t("admin.sortNew")}</option>
        </select>
      </div>
      {listError ? <p className="error">{listError}</p> : null}
      {loaded && items.length === 0 ? <div className="card empty">{t("products.notFound")}</div> : null}
      {items.length > 0 ? (
        <div className="table-wrap">
          <table className="table stack">
            <thead>
              <tr>
                <th>{t("products.name")}</th>
                <th>{t("admin.barcode")}</th>
                <th>{t("products.adg")}</th>
                <th>{t("admin.industry")}</th>
                <th>{t("products.unit")}</th>
                <th aria-label={t("admin.actions")} />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <b>{(locale === "hy" ? item.nameHy : item.nameRu) || item.nameHy}</b>
                    <div className="muted small">{locale === "hy" ? item.nameRu : item.nameHy}</div>
                  </td>
                  <td data-label={t("admin.barcode")}>{item.barcode || <span className="muted">—</span>}</td>
                  <td data-label={t("products.adg")}>{item.atgCode}</td>
                  <td data-label={t("admin.industry")}>{industryName(item.industry)}</td>
                  <td data-label={t("products.unit")}>{unitLabel(item.unit, t)}</td>
                  <td className="actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={t("products.edit")}
                      title={t("products.edit")}
                      onClick={() => {
                        setForm(item);
                        setCodes([]);
                        setSaveError("");
                      }}
                    >
                      <Icon name="edit" size={18} />
                    </button>
                    <ConfirmButton label={t("admin.deleteItem")} onConfirm={() => void remove(item.id)}>
                      <Icon name="trash" size={18} />
                    </ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {items.length < total ? (
        <button type="button" className="btn btn-ghost" onClick={() => void load(items.length)}>
          {t("admin.more")} ({formatAmdAmount(total - items.length)})
        </button>
      ) : null}

      {form ? (
        <div className="drawer-back" onClick={() => setForm(null)}>
          <form className="drawer" onClick={(e: any) => e.stopPropagation()} onSubmit={(e: FormEvent) => void save(e)}>
            <header>
              <h2>{form.id ? t("products.edit") : t("products.add")}</h2>
              <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={() => setForm(null)}>
                <Icon name="close" />
              </button>
            </header>
            <div className="drawer-body">
              <p className="muted">{t("admin.itemHint")}</p>
              <div className="grid-2">
                {text("nameHy", t("products.nameHy"), true)}
                {text("nameRu", t("products.nameRu"), true)}
                {text("barcode", t("admin.barcode"))}
                <label className="field">
                  {t("products.unit")}
                  <select value={form.unit} onChange={(e: any) => setForm({ ...form, unit: e.target.value })}>
                    {["հատ", "կգ", "գ", "լ", "մ"].map((unit) => (
                      <option key={unit} value={unit}>
                        {unitLabel(unit, t)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  {t("products.adg")}
                  <input
                    required
                    value={form.atgCode}
                    onChange={(e: any) => {
                      setForm({ ...form, atgCode: e.target.value });
                      void searchCodes(e.target.value);
                    }}
                  />
                </label>
                <label className="field">
                  {t("admin.industry")}
                  <select value={form.industry} onChange={(e: any) => setForm({ ...form, industry: e.target.value })}>
                    {RETAIL_INDUSTRIES.map((row) => (
                      <option key={row.id} value={row.id}>
                        {industryName(row.id)}
                      </option>
                    ))}
                  </select>
                </label>
                {text("categoryHy", t("admin.categoryHy"))}
                {text("categoryRu", t("admin.categoryRu"))}
                <label className="check">
                  <input type="checkbox" checked={form.defaultQuickTile} onChange={(e: any) => setForm({ ...form, defaultQuickTile: e.target.checked })} />
                  {t("products.quickTile")}
                </label>
              </div>
              {codes.length > 0 ? (
                <div className="hits">
                  <span className="muted small">{t("products.classifier")}</span>
                  {codes.map((hit) => (
                    <button
                      key={hit.code}
                      type="button"
                      onClick={() => {
                        setForm({ ...form, atgCode: hit.code });
                        setCodes([]);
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
              <button type="button" className="btn btn-ghost" onClick={() => setForm(null)}>
                {t("common.cancel")}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t("common.save")}
              </button>
            </footer>
          </form>
        </div>
      ) : null}
    </div>
  );
}
