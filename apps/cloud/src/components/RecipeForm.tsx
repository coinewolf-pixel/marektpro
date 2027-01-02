"use client";

import { useState, type FormEvent } from "react";
import { formatAmdAmount, hasPermission, parseQty, searchGoods, type Role } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { NumberInput } from "@/components/NumberInput";
import { EMPTY_PRODUCT, ProductDrawer, type CabinetProduct, type ProductForm } from "@/components/ProductDrawer";
import type { RecipeRow } from "@/lib/production";
import { recipeCost } from "@/lib/recipe-cost";
import { unitLabel } from "@/lib/units";

type Draft = { productId: string; yieldQty: number; shelfDays: string; lines: Array<{ productId: string; qty: number }> };

/** Из чего и сколько получается. Себестоимость видно сразу, пока рецепт ещё не сохранили. */
export function RecipeForm({ role, recipe, taken, products, onProducts, onSave, onClose }: {
  role: Role;
  recipe?: RecipeRow;
  /** У этих товаров рецепт уже есть. */
  taken: ReadonlySet<string>;
  products: CabinetProduct[];
  onProducts: () => Promise<void>;
  onSave: (body: object) => Promise<string>;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const [draft, setDraft] = useState<Draft>({
    productId: recipe?.productId ?? "", yieldQty: recipe?.yieldQty ?? 1, shelfDays: recipe?.shelfDays == null ? "" : String(recipe.shelfDays), lines: recipe?.lines.map(({ productId, qty }) => ({ productId, qty })) ?? [],
  });
  const [card, setCard] = useState<{ form: ProductForm; as: "product" | "line" } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canCost = hasPermission(role, "cost_view");
  const byId = new Map(products.map((p) => [p.id, p]));
  const name = (p: { nameHy: string; nameRu: string }) => (locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy;
  const product = byId.get(draft.productId);
  const cost = recipeCost(draft, (id) => byId.get(id)?.costPriceAmd ?? null);
  const costless = draft.lines.filter((line) => byId.get(line.productId)?.costPriceAmd == null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const problem = await onSave({ action: "recipe", productId: draft.productId, yieldQty: draft.yieldQty, lines: draft.lines, shelfDays: draft.shelfDays.trim() === "" ? null : Number(draft.shelfDays) });
    setBusy(false);
    setError(problem);
    if (!problem) onClose();
  }
  const add = (id: string) => setDraft((now) => (now.lines.some((l) => l.productId === id) ? now : { ...now, lines: [...now.lines, { productId: id, qty: 1 }] }));
  const pick = (id: string, as: "product" | "line") => (as === "product" ? setDraft((now) => ({ ...now, productId: id, lines: now.lines.filter((l) => l.productId !== id) })) : add(id));

  return (
    <>
    <form className="card recipe-form" onSubmit={(e: any) => void save(e)}>
      <h2>{t(recipe ? "prod.editRecipe" : "prod.newRecipe")}</h2>
      <div className="plan-add">
        <div className="field grow">
          {t("prod.what")}
          {product ? (
            <button type="button" className="btn btn-ghost" disabled={Boolean(recipe)} onClick={() => setDraft({ ...draft, productId: "" })}>
              {name(product)} {recipe ? null : <Icon name="close" size={16} />}
            </button>
          ) : (
            <GoodsSearch
              goods={products.filter((p) => !p.isMaterial && !taken.has(p.id))}
              label={t("prod.findProduct")}
              newLabel={t("receive.create")}
              onPick={(id) => pick(id, "product")}
              onNew={(text) => setCard({ as: "product", form: { ...EMPTY_PRODUCT, nameHy: text, nameRu: text } })}
            />
          )}
        </div>
        <div className="field">
          {t("prod.yield")}
          <span className="row">
            <NumberInput value={draft.yieldQty} parse={parseQty} label={t("prod.yield")} onCommit={(yieldQty) => setDraft({ ...draft, yieldQty })} /> {product ? unitLabel(product.unit, t) : ""}
          </span>
        </div>
        <label className="field">
          {t("prod.shelf")}
          <input inputMode="numeric" placeholder="—" value={draft.shelfDays} onChange={(e: any) => setDraft({ ...draft, shelfDays: e.target.value.replace(/\D/g, "").slice(0, 4) })} />
        </label>
      </div>
      <p className="hint">{t("prod.yieldHint")}</p>
      <h3>{t("prod.lines")}</h3>
      {draft.lines.length > 0 ? (
        <table className="table stack plan-table">
          <tbody>
            {draft.lines.map((line) => {
              const item = byId.get(line.productId);
              return item ? (
                <tr key={line.productId}>
                  <td>
                    <b>{name(item)}</b>
                    {canCost ? <div className="muted small">{item.costPriceAmd == null ? t("prod.noCost") : `${formatAmdAmount(item.costPriceAmd)} ${t("common.amd")} / ${unitLabel(item.unit, t)}`}</div> : null}
                  </td>
                  <td data-label={t("stock.qty")}>
                    <span className="row">
                      <NumberInput value={line.qty} parse={parseQty} label={`${t("stock.qty")}: ${name(item)}`} onCommit={(qty) => setDraft({ ...draft, lines: draft.lines.map((l) => (l === line ? { ...l, qty } : l)) })} /> {unitLabel(item.unit, t)}
                      <button type="button" className="icon-btn" aria-label={`${t("products.delete")}: ${name(item)}`} onClick={() => setDraft({ ...draft, lines: draft.lines.filter((l) => l !== line) })}>
                        <Icon name="close" size={18} />
                      </button>
                    </span>
                  </td>
                </tr>
              ) : null;
            })}
          </tbody>
        </table>
      ) : null}
      <GoodsSearch
        goods={products.filter((p) => p.id !== draft.productId && !draft.lines.some((l) => l.productId === p.id))}
        label={t("prod.findLine")}
        newLabel={t("prod.newMaterial")}
        onPick={(id) => pick(id, "line")}
        onNew={(text) => setCard({ as: "line", form: { ...EMPTY_PRODUCT, nameHy: text, nameRu: text, unit: "կգ", isMaterial: true } })}
      />
      {canCost && draft.lines.length > 0 ? (
        <p className="recipe-cost">
          {cost === null ? (
            <span className="muted">{t("prod.costUnknown").replace("{names}", costless.map((l) => name(byId.get(l.productId) ?? { nameHy: "", nameRu: "" })).join(", "))}</span>
          ) : (
            <>
              {t("prod.unitCost")}: <b>{formatAmdAmount(cost)} {t("common.amd")}</b>
              {product && product.salePriceAmd > 0 ? ` · ${t("products.price")}: ${formatAmdAmount(product.salePriceAmd)} ${t("common.amd")} · ${t("products.margin")}: ${Math.round(((product.salePriceAmd - cost) / product.salePriceAmd) * 100)} %` : null}
            </>
          )}
        </p>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="form-foot">
        <button type="submit" className="btn btn-primary" disabled={busy || !product || draft.lines.length === 0}>{t(busy ? "common.loading" : "common.save")}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t("products.cancel")}</button>
      </div>
    </form>
      {/* карточка товара сама форма: внутри рецепта ей быть нельзя */}
      {card ? (
        <ProductDrawer
          initial={card.form}
          canCost={canCost}
          onClose={() => setCard(null)}
          onSaved={async (saved) => {
            await onProducts();
            pick(saved.id, card.as);
            setCard(null);
          }}
        />
      ) : null}
    </>
  );
}

function GoodsSearch({ goods, label, newLabel, onPick, onNew }: { goods: CabinetProduct[]; label: string; newLabel: string; onPick: (id: string) => void; onNew: (text: string) => void }) {
  const { locale } = useLocale();
  const [query, setQuery] = useState("");
  const text = query.trim();
  const found = text.length < 2 ? [] : searchGoods(text, goods).slice(0, 8);
  const done = (act: () => void) => {
    setQuery("");
    act();
  };
  return (
    <div className="scanbox">
      <label className="search-box">
        <Icon name="search" />
        <input
          autoComplete="off"
          placeholder={label}
          aria-label={label}
          value={query}
          onChange={(e: any) => setQuery(e.target.value)}
          onKeyDown={(e: any) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (found.length === 1) done(() => onPick(found[0]!.id));
          }}
        />
      </label>
      {text.length >= 2 ? (
        <div className="scan-matches">
          {found.map((p) => (
            <button key={p.id} type="button" onClick={() => done(() => onPick(p.id))}>
              <b>{(locale === "hy" ? p.nameHy : p.nameRu) || p.nameHy}</b>
              <span className="muted small">{p.barcodes[0] ?? ""}</span>
            </button>
          ))}
          <button type="button" onClick={() => done(() => onNew(text))}>
            <b>
              + {newLabel} «{text}»
            </b>
          </button>
        </div>
      ) : null}
    </div>
  );
}
