"use client";

import { useCallback, useEffect, useState } from "react";
import { formatAmdAmount, hasPermission, parseQty, roundQty, type Role } from "@marketpro/shared";
import { BranchFilter, branchQuery, readStoredBranch, type BranchOption } from "@/components/BranchFilter";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { LabelPanel } from "@/components/LabelPanel";
import { NumberInput } from "@/components/NumberInput";
import type { CabinetProduct } from "@/components/ProductDrawer";
import { RecipeForm } from "@/components/RecipeForm";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { formatDateTime } from "@/lib/format";
import { dayOf } from "@/lib/period";
import type { ProductionLine, ProductionRow, RecipeRow } from "@/lib/production";
import { unitLabel } from "@/lib/units";

const TABS = { bake: "prod.tabBake", recipes: "prod.tabRecipes", log: "prod.tabLog" } as const;
type Tab = keyof typeof TABS;
/** Сколько не хватает до обычных продаж этого дня и заказов: за ними придут сверх обычного. */
const missing = (row: RecipeRow) => {
  const need = Math.max(0, (row.usualQty ?? 0) + row.orderedQty - Math.max(0, row.stockQty));
  return row.unit === "հատ" ? Math.ceil(Number(need.toFixed(6))) : roundQty(need);
};

/** Своё производство: что приготовить, из чего и что уже приготовили. */
export default function ProductionPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role | null>(null);
  const [tab, setTab] = useState<Tab>("bake");
  const [branchId, setBranchId] = useState("all");
  const [tomorrow, setTomorrow] = useState(false);
  const [recipes, setRecipes] = useState<RecipeRow[] | null>(null);
  const [maker, setMaker] = useState("");
  /** Рецепт, для которого открыта печать этикетки. */
  const [labelFor, setLabelFor] = useState("");
  const [products, setProducts] = useState<CabinetProduct[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [log, setLog] = useState<ProductionRow[] | null>(null);
  /** Сколько готовим: пусто, пока человек не вписал. */
  const [plan, setPlan] = useState<Record<string, number>>({});
  const [batchId, setBatchId] = useState("");
  const [editing, setEditing] = useState<RecipeRow | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const canCost = role ? hasPermission(role, "cost_view") : false;
  const name = (p: { nameHy: string; nameRu: string }) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;
  const many = (qty: number, unit: string) => `${qty} ${unitLabel(unit, t)}`;

  useEffect(() => {
    setBranchId(readStoredBranch());
    setBatchId(crypto.randomUUID());
    void fetch("/api/auth/me").then((r) => r.json()).then((me: { user: { role: Role } }) => setRole(me.user.role)).catch(() => null);
  }, []);
  const load = useCallback(async () => {
    const query = branchQuery(branchId);
    const join = query ? "&" : "?";
    const [list, docs] = await Promise.all([fetch(`/api/production${query}${join}day=${tomorrow ? "tomorrow" : "today"}`).catch(() => null), fetch(`/api/production${query}${join}list=1`).catch(() => null)]);
    if (list?.ok) {
      const data = (await list.json()) as { recipes: RecipeRow[]; maker: string };
      setRecipes(data.recipes);
      setMaker(data.maker);
    } else setMessage({ bad: true, text: t("error.network") });
    if (docs?.ok) setLog(((await docs.json()) as { documents: ProductionRow[] }).documents);
  }, [branchId, tomorrow, t]);
  const loadGoods = useCallback(async () => {
    const res = await fetch("/api/stock").catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { products: CabinetProduct[]; branches: BranchOption[] };
    setProducts(data.products);
    setBranches(data.branches);
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => void loadGoods(), [loadGoods]);
  useAutoRefresh(load);

  /** Возвращает текст ошибки; пусто: получилось. */
  async function send(body: object): Promise<string> {
    const res = await fetch("/api/production", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const answer = (await res?.json().catch(() => null)) as { messageHy?: string; messageRu?: string; number?: string } | null;
    if (!res?.ok) return (locale === "hy" ? answer?.messageHy : answer?.messageRu) || t(res ? "common.error" : "error.network");
    await Promise.all([load(), loadGoods()]);
    return "";
  }

  const chosen = (recipes ?? []).flatMap((row) => ((plan[row.productId] ?? 0) > 0 ? [{ row, qty: plan[row.productId]! }] : []));
  // чего не хватит: предупреждаем, но не мешаем, хлеб мог быть уже испечён
  const need = new Map<string, { item: RecipeRow["lines"][number]; qty: number }>();
  for (const { row, qty } of chosen) for (const line of row.lines) need.set(line.productId, { item: line, qty: (need.get(line.productId)?.qty ?? 0) + (line.qty * qty) / row.yieldQty });
  const short = [...need.values()].filter(({ item, qty }) => roundQty(qty) > item.stockQty);
  const place = branches.length > 1 && branchId === "all" ? branches[0] : undefined;

  async function bake() {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    const problem = await send({ action: "produce", batchId, branchId: branchId === "all" ? undefined : branchId, lines: chosen.map(({ row, qty }) => ({ productId: row.productId, qty })) });
    setBusy(false);
    setMessage(problem ? { bad: true, text: problem } : { text: t("prod.done") });
    if (problem) return;
    setPlan({});
    setBatchId(crypto.randomUUID());
  }
  const act = (body: object) => void send(body).then((problem) => setMessage(problem ? { bad: true, text: problem } : null));

  if (role && !hasPermission(role, "stock")) return <p className="error">{t("error.forbidden")}</p>;
  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.production")}</h1>
        <div className="filters">
          <BranchFilter value={branchId} onChange={setBranchId} />
          {tab === "recipes" && !editing ? (
            <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
              <Icon name="plus" size={18} /> {t("prod.newRecipe")}
            </button>
          ) : null}
        </div>
      </div>
      <div className="segmented stock-mode" role="tablist">
        {(Object.keys(TABS) as Tab[]).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => { setTab(id); setMessage(null); }}>
            {t(TABS[id])}
          </button>
        ))}
      </div>
      {message ? <p className={message.bad ? "error" : "banner"} role={message.bad ? "alert" : "status"}>{message.text}</p> : null}
      {!recipes ? <p className="muted">{t("common.loading")}</p> : null}

      {recipes && tab === "bake" ? (
        recipes.length === 0 ? (
          <div className="card empty">
            <p>{t("prod.noRecipes")}</p>
            <button type="button" className="btn btn-primary" onClick={() => { setTab("recipes"); setEditing("new"); }}>
              {t("prod.newRecipe")}
            </button>
          </div>
        ) : (
          <section className="receive">
            <p className="muted">{t("prod.bakeHint")}</p>
            <div className="plan-bar">
              <div className="chips" role="group" aria-label={t("prod.tabBake")}>
                {[false, true].map((next) => (
                  <button key={String(next)} type="button" className={tomorrow === next ? "active" : ""} aria-pressed={tomorrow === next} onClick={() => setTomorrow(next)}>
                    {t(next ? "prod.tomorrow" : "prod.today")}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-ghost" onClick={() => setPlan(Object.fromEntries(recipes.map((row) => [row.productId, missing(row)])))}>
                {t("prod.fill")}
              </button>
            </div>
            {place ? <p className="muted">{t("prod.place").replace("{name}", place.name)}</p> : null}
            <div className="table-wrap">
              <table className="table stack plan-table">
                <thead>
                  <tr>
                    <th>{t("products.name")}</th>
                    <th className="num">{t("exp.onShelf")}</th>
                    <th className="num">{t(tomorrow ? "prod.usualTomorrow" : "prod.usualToday")}</th>
                    {recipes.some((row) => row.orderedQty > 0) ? <th className="num">{t("prod.ordered")}</th> : null}
                    <th>{t("prod.make")}</th>
                  </tr>
                </thead>
                <tbody>
                  {recipes.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <b>{name(row)}</b>
                        {canCost && row.unitCostAmd !== null ? <div className="muted small">{t("prod.unitCost")}: {money(row.unitCostAmd)}</div> : null}
                      </td>
                      <td className="num" data-label={t("exp.onShelf")}>{many(row.stockQty, row.unit)}</td>
                      <td className="num" data-label={t(tomorrow ? "prod.usualTomorrow" : "prod.usualToday")}>{row.usualQty === null ? "—" : many(Math.round(row.usualQty * 10) / 10, row.unit)}</td>
                      {recipes.some((r) => r.orderedQty > 0) ? <td className="num" data-label={t("prod.ordered")}>{row.orderedQty > 0 ? many(row.orderedQty, row.unit) : "—"}</td> : null}
                      <td data-label={t("prod.make")}>
                        <span className="row">
                          <NumberInput value={plan[row.productId] ?? 0} parse={(text) => (/^\s*0*\s*$/.test(text) ? 0 : parseQty(text))} label={`${t("prod.make")}: ${name(row)}`} onCommit={(qty) => setPlan({ ...plan, [row.productId]: qty })} /> {unitLabel(row.unit, t)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {need.size > 0 ? <p className="muted">{t("prod.willUse")} {[...need.values()].map(({ item, qty }) => `${name(item)} ${many(roundQty(qty), item.unit)}`).join(", ")}</p> : null}
            {short.length > 0 ? (
              <p className="banner warn">
                {t("prod.short")} {short.map(({ item, qty }) => `${name(item)}: ${t("prod.needHave").replace("{need}", many(roundQty(qty), item.unit)).replace("{have}", many(item.stockQty, item.unit))}`).join("; ")}
              </p>
            ) : null}
            {chosen.length > 0 ? (
              <div className="receive-bar">
                <span>
                  {t("receive.positions")}: <b>{chosen.length}</b>
                  {canCost && chosen.every(({ row }) => row.unitCostAmd !== null) ? <> · {t("prod.cost")}: <b>{money(chosen.reduce((sum, { row, qty }) => sum + row.unitCostAmd! * qty, 0))}</b></> : null}
                </span>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void bake()}>
                  {t(busy ? "common.loading" : "prod.save")}
                </button>
              </div>
            ) : null}
          </section>
        )
      ) : null}

      {recipes && tab === "recipes" ? (
        <section className="receive">
          {role && editing ? (
            <RecipeForm
              key={editing === "new" ? "new" : editing.id}
              role={role}
              recipe={editing === "new" ? undefined : editing}
              taken={new Set(recipes.map((r) => r.productId))}
              products={products}
              onProducts={loadGoods}
              onSave={send}
              onClose={() => setEditing(null)}
            />
          ) : null}
          {recipes.length === 0 && !editing ? <div className="card empty">{t("prod.noRecipes")}</div> : null}
          {recipes.map((row) => (
            <article key={row.id} className="card recipe">
              <div className="order-head">
                <div>
                  <h2>{name(row)}</h2>
                  <p className="muted small">
                    {t("prod.yield")}: {many(row.yieldQty, row.unit)}
                    {row.shelfDays === null ? "" : ` · ${t("prod.shelf")}: ${row.shelfDays}`}
                    {canCost ? ` · ${t("prod.unitCost")}: ${row.unitCostAmd === null ? "—" : money(row.unitCostAmd)}` : ""}
                    {row.salePriceAmd ? ` · ${t("products.price")}: ${money(row.salePriceAmd)}` : ""}
                  </p>
                </div>
                <span className="row">
                  <button type="button" className="icon-btn" aria-expanded={labelFor === row.id} aria-label={`${t("pack.title")}: ${name(row)}`} title={t("pack.title")} onClick={() => setLabelFor(labelFor === row.id ? "" : row.id)}>
                    <Icon name="printer" size={18} />
                  </button>
                  <button type="button" className="icon-btn" aria-label={`${t("prod.editRecipe")}: ${name(row)}`} onClick={() => setEditing(row)}>
                    <Icon name="edit" size={18} />
                  </button>
                  <ConfirmButton label={`${t("products.delete")}: ${name(row)}`} onConfirm={() => act({ action: "deleteRecipe", id: row.id })}>
                    <Icon name="trash" size={18} />
                  </ConfirmButton>
                </span>
              </div>
              <p>{row.lines.map((line) => `${name(line)} ${many(line.qty, line.unit)}`).join(", ")}</p>
              {labelFor === row.id ? <LabelPanel recipe={row} maker={maker} madeOn={dayOf(Date.now())} copies={row.unit === "հատ" ? row.yieldQty : 1} onSave={send} onClose={() => setLabelFor("")} /> : null}
            </article>
          ))}
        </section>
      ) : null}

      {log && tab === "log" ? <Log rows={log} canCost={canCost} recipes={recipes ?? []} maker={maker} onSave={send} onCancel={async () => void (await Promise.all([load(), loadGoods()]))} /> : null}
    </div>
  );
}

function Log({ rows, canCost, recipes, maker, onSave, onCancel }: { rows: ProductionRow[]; canCost: boolean; recipes: RecipeRow[]; maker: string; onSave: (body: object) => Promise<string>; onCancel: () => Promise<void> }) {
  const { t, locale } = useLocale();
  const [open, setOpen] = useState<{ id: string; made: ProductionLine[]; used: ProductionLine[] } | null>(null);
  const [error, setError] = useState("");
  const [labelFor, setLabelFor] = useState("");
  const url = (id: string) => `/api/production/${encodeURIComponent(id)}`;
  async function show(id: string) {
    setLabelFor("");
    if (open?.id === id) return setOpen(null);
    const res = await fetch(url(id)).catch(() => null);
    setError(res?.ok ? "" : t("error.network"));
    if (res?.ok) setOpen({ id, ...((await res.json()) as { made: ProductionLine[]; used: ProductionLine[] }) });
  }
  async function cancel(id: string) {
    const res = await fetch(url(id), { method: "DELETE" }).catch(() => null);
    setError(res?.ok ? "" : t("error.network"));
    setOpen(null);
    await onCancel();
  }
  /** Кнопка есть только у готового, у которого рецепт ещё живой. */
  const lines = (title: string, list: ProductionLine[], madeOn?: string) => (
    <>
      <p className="muted small">{title}</p>
      <ul>
        {list.map((line) => {
          const recipe = madeOn ? recipes.find((r) => r.productId === line.productId) : undefined;
          const title = (locale === "hy" ? line.nameHy : line.nameRu) || line.nameHy;
          return (
            <li key={line.productId} className={recipe ? "with-label" : ""}>
              <span className="grow">{title}</span>
              <span>{line.qty} {unitLabel(line.unit, t)}</span>
              {recipe ? (
                <button type="button" className="icon-btn" aria-expanded={labelFor === recipe.id} aria-label={`${t("pack.title")}: ${title}`} title={t("pack.title")} onClick={() => setLabelFor(labelFor === recipe.id ? "" : recipe.id)}>
                  <Icon name="printer" size={18} />
                </button>
              ) : null}
              {recipe && labelFor === recipe.id ? <LabelPanel recipe={recipe} maker={maker} madeOn={madeOn!} copies={line.unit === "հատ" ? line.qty : 1} onSave={onSave} onClose={() => setLabelFor("")} /> : null}
            </li>
          );
        })}
      </ul>
    </>
  );
  return (
    <section className="receive">
      {error ? <p className="error" role="alert">{error}</p> : null}
      {rows.length === 0 ? <div className="card empty">{t("prod.logEmpty")}</div> : null}
      {rows.map((row) => (
        <article key={row.id} className={`card delivery ${row.canceledAt ? "canceled" : ""}`}>
          <button type="button" aria-expanded={open?.id === row.id} onClick={() => void show(row.id)}>
            <span className="grow">
              <b>№ {row.number} · {formatDateTime(row.createdAt)}</b>
              <span className="muted small">{[row.branch, row.author, `${t("receive.positions")}: ${row.positions}`].filter(Boolean).join(" · ")}</span>
            </span>
            {row.canceledAt ? <span className="tag bad">{t("delivery.canceled")}</span> : null}
            {canCost && row.totalAmd ? <strong>{formatAmdAmount(row.totalAmd)} {t("common.amd")}</strong> : null}
          </button>
          {open?.id === row.id ? (
            <div className="delivery-lines">
              {lines(t("prod.made"), open.made, row.canceledAt ? undefined : dayOf(Date.parse(row.createdAt)))}
              {lines(t("prod.used"), open.used)}
              {row.canceledAt ? null : (
                <div className="delivery-cancel">
                  <span className="muted small">{t("prod.cancelHint")}</span>
                  <ConfirmButton className="btn btn-ghost btn-sm" sure={t("delivery.cancelSure")} label={t("prod.cancel")} onConfirm={() => void cancel(row.id)}>
                    {t("prod.cancel")}
                  </ConfirmButton>
                </div>
              )}
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}
