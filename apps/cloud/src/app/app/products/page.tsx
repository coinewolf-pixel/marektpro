"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { formatAmdAmount, hasPermission, searchGoods, tillCodeOf, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { ConfirmButton } from "@/components/ConfirmButton";
import { unitLabel } from "@/lib/units";
import { Icon } from "@/components/Icon";
import { FillGoods, type ProductFill } from "@/components/FillGoods";
import { ReadyGoods } from "@/components/ReadyGoods";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { EMPTY_PRODUCT, ProductDrawer, productToForm, type CabinetProduct as Product, type ProductForm } from "@/components/ProductDrawer";
import { SectionList, SectionRow, useSections } from "@/components/Sections";
import { printLabels } from "@/lib/print-labels";

export default function ProductsPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [products, setProducts] = useState<Product[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState<ProductForm | null>(null);
  const [ready, setReady] = useState(false);
  const [q, setQ] = useState("");
  /** Товары, у которых код ԱՏԳ не подходит к названию. */
  const [doubts, setDoubts] = useState<ReadonlySet<string>>(new Set());
  const [onlyDoubts, setOnlyDoubts] = useState(false);
  /** Чего не хватает в карточках и что нашлось по штрихкоду. */
  const [fills, setFills] = useState<ProductFill[]>([]);
  const [filling, setFilling] = useState(false);
  const [filled, setFilled] = useState(0);
  const canStock = hasPermission(role, "stock");
  const canCost = hasPermission(role, "cost_view");

  async function load() {
    const meRes = await fetch("/api/auth/me");
    // вход проверяет общий каркас: он отличает закрытый доступ от сайта, который перезапускается
    if (!meRes.ok) return;
    const me = (await meRes.json()) as { user?: { role: Role } };
    if (!me.user) {
      window.location.href = "/login";
      return;
    }
    setRole(me.user.role);
    const data = (await fetch("/api/products").then((r) => r.json())) as { products: Product[] };
    setProducts(data.products ?? []);
    setLoaded(true);
    if (!hasPermission(me.user.role, "stock")) return;
    const checked = (await fetch("/api/products/doubts").then((r) => (r.ok ? r.json() : { ids: [] })).catch(() => ({ ids: [] }))) as { ids: string[] };
    setDoubts(new Set(checked.ids));
    if (checked.ids.length === 0) setOnlyDoubts(false);
    // каталоги отвечают не сразу: список товаров их не ждёт
    const found = (await fetch("/api/products/fill").then((r) => (r.ok ? r.json() : { items: [] })).catch(() => ({ items: [] }))) as { items: ProductFill[] };
    setFills(found.items);
  }

  useEffect(() => {
    void load();
  }, []);

  const pool = useMemo(() => (onlyDoubts ? products.filter((p) => doubts.has(p.id)) : products), [products, onlyDoubts, doubts]);
  const { sections, pick, goods, choose, key } = useSections(pool);
  const filtered = searchGoods(q, goods);
  const rows = useMoreRows(filtered, `${key}/${q}`);

  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  const stockTag = (p: Product) => (p.stockQty <= 0 ? "tag bad" : p.stockQty <= p.minStockQty ? "tag warn" : "tag");

  return (
    <div className="page">
      <div className="page-head">
        <h1>
          {t("app.products")} {loaded ? <span className="count">{products.length}</span> : null}
        </h1>
        {canStock ? (
          <div className="page-actions">
            <button className="btn btn-ghost" type="button" onClick={() => setReady(true)}>
              <Icon name="list" size={18} /> {t("ready.title")}
            </button>
            <Link className="btn btn-ghost" href="/app/stock#import">
              <Icon name="reports" size={18} /> {t("products.fromExcel")}
            </Link>
            <button className="btn btn-primary" type="button" onClick={() => setForm(EMPTY_PRODUCT)}>
              <Icon name="plus" size={18} /> {t("products.add")}
            </button>
          </div>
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

      {filled > 0 ? <div className="banner doubts" role="status">{t("fill.done").replace("{n}", String(filled))}</div> : null}
      {fills.length > 0 ? (
        <div className="banner doubts" role="status">
          <span>{t("fill.banner").replace("{n}", String(fills.length))}</span>
          <button className="btn btn-ghost" type="button" onClick={() => setFilling(true)}>{t("fill.show")}</button>
        </div>
      ) : null}
      {doubts.size > 0 ? (
        <div className="banner warn doubts" role="status">
          <span>{t("products.doubts").replace("{n}", String(doubts.size))}</span>
          <button className="btn btn-ghost" type="button" aria-pressed={onlyDoubts} onClick={() => setOnlyDoubts(!onlyDoubts)}>
            {t(onlyDoubts ? "products.doubtsAll" : "products.doubtsShow")}
          </button>
        </div>
      ) : null}
      <div className="with-sections">
      <SectionList sections={sections} pick={pick} total={pool.length} onPick={choose} />
      <div>
      {loaded ? null : <p className="muted">{t("common.loading")}</p>}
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
              {rows.visible.map((p, index) => (
                <Fragment key={p.id}>
                {q.trim() ? null : <SectionRow product={p} before={rows.visible[index - 1]} pick={pick} sections={sections} columns={4 + (canCost ? 2 : 0) + (canStock ? 1 : 0)} />}
                <tr>
                  <td data-label={t("products.name")}>
                    <b>{(locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy}</b>
                    <div className="muted small">
                      {tillCodeOf(p) ? `${t("codes.short").replace("{code}", tillCodeOf(p)!)} · ` : ""}
                      {p.brand ? `${p.brand} · ` : ""}
                      {p.sku}
                      {p.barcodes[0] ? ` · ${p.barcodes[0]}` : ""}
                      {p.isQuickTile ? ` · ★` : ""}
                    </div>
                  </td>
                  <td className="nowrap" data-label={t("products.adg")}>
                    {doubts.has(p.id) ? <span className="tag warn">{p.adgCode}</span> : p.adgCode} / {p.dep}
                  </td>
                  <td data-label={t("products.price")} className="num strong">
                    {p.isMaterial ? <span className="tag">{t("prod.materialTag")}</span> : money(p.salePriceAmd)}
                    {p.wholesalePriceAmd ? <div className="muted small">{t("wh.tag")} {money(p.wholesalePriceAmd)}{p.wholesaleFromQty ? ` · ${p.wholesaleFromQty}+` : ""}</div> : null}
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
                        aria-label={t("label.print")}
                        title={t("label.print")}
                        onClick={() => printLabels([{ product: p, copies: 1 }])}
                      >
                        <Icon name="printer" size={18} />
                      </button>
                      <button
                        className="icon-btn"
                        type="button"
                        aria-label={t("products.edit")}
                        title={t("products.edit")}
                        onClick={() => setForm(productToForm(p))}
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
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <MoreButton left={rows.left} onClick={rows.more} />
      </div>
      </div>

      {canStock && form ? (
        <ProductDrawer
          initial={form}
          canCost={canCost}
          onClose={() => setForm(null)}
          onSaved={async () => {
            await load();
            setForm(null);
          }}
        />
      ) : null}
      {canStock && filling ? (
        <FillGoods
          products={products}
          fills={fills}
          onClose={() => setFilling(false)}
          onDone={async (count) => {
            setFilled(count);
            setFilling(false);
            setFills([]);
            await load();
          }}
        />
      ) : null}
      {canStock && ready ? <ReadyGoods products={products} onAdded={load} onClose={() => setReady(false)} /> : null}
    </div>
  );
}
