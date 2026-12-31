"use client";

import { useDeferredValue, useState } from "react";
import { READY_GOODS, READY_GROUPS, UNITS, findReady, formatAmdAmount, tillCodeOf, tillGroupName, type ReadyGood } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { CabinetProduct } from "@/components/ProductDrawer";
import { unitLabel } from "@/lib/units";

interface Draft {
  price: string;
  unit: string;
}

/** Готовый список товаров без штрихкода: код ԱՏԳ уже стоит, магазин вписывает только цену. */
export function ReadyGoods({ products, onAdded, onClose }: {
  products: CabinetProduct[];
  onAdded: () => Promise<void> | void;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const [groupId, setGroupId] = useState<string>(READY_GROUPS[0]!.group.id);
  const [find, setFind] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [added, setAdded] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const needle = useDeferredValue(find).trim().toLowerCase();
  const goods = needle
    ? READY_GOODS.filter((good) => `${good.nameHy} ${good.nameRu} ${good.adgCode}`.toLowerCase().includes(needle))
    : READY_GROUPS.find(({ group }) => group.id === groupId)!.goods;
  const priced = READY_GOODS.filter((good) => Number(drafts[good.nameRu]?.price) > 0 && !findReady(good, products));
  const draftOf = (good: ReadyGood): Draft => drafts[good.nameRu] ?? { price: "", unit: good.unit };
  const change = (good: ReadyGood, patch: Partial<Draft>) => {
    setAdded(0);
    setDrafts((prev) => ({ ...prev, [good.nameRu]: { ...(prev[good.nameRu] ?? { price: "", unit: good.unit }), ...patch } }));
  };

  /** Enter ведёт к следующей цене: список заполняют одной рукой. */
  const next = (e: any) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const fields = [...(e.currentTarget as HTMLInputElement).closest(".ready-rows")!.querySelectorAll<HTMLInputElement>("input")];
    fields[fields.indexOf(e.currentTarget) + 1]?.focus();
  };

  async function save() {
    setBusy(true);
    setError("");
    try {
      const goods = priced.map((good) => ({ name: good.nameRu, priceAmd: Number(draftOf(good).price), unit: draftOf(good).unit }));
      const res = await fetch("/api/products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "ready", goods }) });
      const body = (await res.json().catch(() => ({}))) as { products?: unknown[]; messageHy?: string; messageRu?: string };
      if (!res.ok || !body.products) return setError((locale === "hy" ? body.messageHy : body.messageRu) || t("common.error"));
      await onAdded();
      setDrafts({});
      setAdded(body.products.length);
    } catch {
      setError(t("error.network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-back codes-back">
      <div className="codes" role="dialog" aria-modal="true" aria-label={t("ready.title")}>
        <div className="codes-head">
          <h2>{t("ready.title")}</h2>
          <input value={find} autoComplete="off" placeholder={t("ready.find")} aria-label={t("ready.find")} onChange={(e: any) => setFind(e.target.value)} />
          <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}><Icon name="close" /></button>
        </div>
        <p className="codes-tip show">{t("ready.hint")}</p>
        <div className="codes-body">
          <div className="codes-groups many">
            {READY_GROUPS.map(({ group, goods: own }) => (
              <button key={group.id} type="button" aria-pressed={!needle && group.id === groupId} onClick={() => { setGroupId(group.id); setFind(""); }}>
                {tillGroupName(group, locale)}
                <span>{own.length}</span>
              </button>
            ))}
          </div>
          <div className="ready-rows" key={needle ? "find" : groupId}>
            {goods.map((good) => {
              const has = findReady(good, products);
              const draft = draftOf(good);
              const name = locale === "hy" ? good.nameHy : good.nameRu;
              return (
                <div key={good.nameRu} className={has ? "ready-row has" : Number(draft.price) > 0 ? "ready-row on" : "ready-row"}>
                  <b>{name}</b>
                  <span className="muted">{good.adgCode}</span>
                  {has ? (
                    <span className="ready-has">
                      {tillCodeOf(has) ? `${t("codes.short").replace("{code}", tillCodeOf(has)!)}, ` : ""}
                      {formatAmdAmount(has.salePriceAmd)} ֏ / {unitLabel(has.unit, t)}
                    </span>
                  ) : (
                    <span className="ready-edit">
                      <input
                        value={draft.price}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={8}
                        placeholder={t("ready.price")}
                        aria-label={`${name}: ${t("ready.price")}`}
                        onChange={(e: any) => change(good, { price: e.target.value.replace(/\D/g, "").replace(/^0+/, "") })}
                        onKeyDown={next}
                      />
                      ֏ /
                      <select value={draft.unit} aria-label={`${name}: ${t("products.unit")}`} onChange={(e: any) => change(good, { unit: e.target.value })}>
                        {UNITS.map((unit) => <option key={unit} value={unit}>{unitLabel(unit, t)}</option>)}
                      </select>
                    </span>
                  )}
                </div>
              );
            })}
            {goods.length === 0 ? <p>{t("ready.none")}</p> : null}
          </div>
        </div>
        <div className="ready-foot">
          <span className={error ? "error" : "ok"} role="status">{error || (added > 0 ? t("ready.added").replace("{n}", String(added)) : "")}</span>
          <button type="button" className="btn btn-primary" disabled={busy || priced.length === 0} onClick={() => void save()}>
            {t("ready.save")}{priced.length > 0 ? `: ${priced.length}` : ""}
          </button>
        </div>
      </div>
    </div>
  );
}
