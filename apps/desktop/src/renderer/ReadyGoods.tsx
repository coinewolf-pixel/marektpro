import { useDeferredValue, useState, type KeyboardEvent } from "react";
import { READY_GOODS, READY_GROUPS, UNITS, findReady, formatAmdAmount, tillCodeOf, tillGroupName, type Locale, type ReadyGood } from "@marketpro/shared";
import type { ProductRecord } from "../shared/types";
import { dt, unitLabel } from "./i18n";
import { Icon } from "./Icon";
import { useDeviceAction } from "./useDeviceAction";

interface Draft {
  price: string;
  unit: string;
}

/** Готовый список товаров без штрихкода: код ԱՏԳ уже стоит, магазин вписывает только цену. */
export function ReadyGoods({ locale, products, onAdded, onClose }: {
  locale: Locale;
  products: ProductRecord[];
  onAdded: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [groupId, setGroupId] = useState<string>(READY_GROUPS[0]!.group.id);
  const [find, setFind] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [added, setAdded] = useState(0);
  const { busy, error, run } = useDeviceAction(locale);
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
  const next = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    const fields = [...e.currentTarget.closest(".ready-rows")!.querySelectorAll<HTMLInputElement>("input")];
    fields[fields.indexOf(e.currentTarget) + 1]?.focus();
  };

  const save = () =>
    run(async () => {
      const saved = await window.marketpro.addReadyGoods(priced.map((good) => ({ name: good.nameRu, priceAmd: Number(draftOf(good).price), unit: draftOf(good).unit })));
      await onAdded();
      setDrafts({});
      setAdded(saved.length);
    });

  return (
    <div className="modal codes-back">
      <div className="codes" role="dialog" aria-modal="true" aria-label={dt(locale, "ready.title")}>
        <div className="codes-head">
          <h2>{dt(locale, "ready.title")}</h2>
          <input value={find} autoComplete="off" placeholder={dt(locale, "ready.find")} aria-label={dt(locale, "ready.find")} onChange={(e) => setFind(e.target.value)} />
          <button data-back className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={onClose}><Icon name="close" /></button>
        </div>
        <p className="codes-tip show">{dt(locale, "ready.hint")}</p>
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
                      {tillCodeOf(has) ? `${dt(locale, "codes.short").replace("{code}", tillCodeOf(has)!)}, ` : ""}
                      {formatAmdAmount(has.salePriceAmd)} ֏ / {unitLabel(locale, has.unit)}
                    </span>
                  ) : (
                    <span className="ready-edit">
                      <input
                        value={draft.price}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={8}
                        placeholder={dt(locale, "ready.price")}
                        aria-label={`${name}: ${dt(locale, "ready.price")}`}
                        onChange={(e) => change(good, { price: e.target.value.replace(/\D/g, "").replace(/^0+/, "") })}
                        onKeyDown={next}
                      />
                      ֏ /
                      <select value={draft.unit} aria-label={`${name}: ${dt(locale, "products.unit")}`} onChange={(e) => change(good, { unit: e.target.value })}>
                        {UNITS.map((unit) => <option key={unit} value={unit}>{unitLabel(locale, unit)}</option>)}
                      </select>
                    </span>
                  )}
                </div>
              );
            })}
            {goods.length === 0 ? <p>{dt(locale, "ready.none")}</p> : null}
          </div>
        </div>
        <div className="ready-foot">
          <span className={error ? "error" : "ok"} role="status">{error || (added > 0 ? dt(locale, "ready.added").replace("{n}", String(added)) : "")}</span>
          <button className="accent" disabled={busy || priced.length === 0} onClick={() => void save()}>
            {dt(locale, "ready.save")}{priced.length > 0 ? `: ${priced.length}` : ""}
          </button>
        </div>
      </div>
    </div>
  );
}
