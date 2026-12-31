"use client";

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { findTyped, formatAmdAmount, searchGoods, tillCodeList, tillCodeOf, tillGroupName, type CodedProduct } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { isTouch } from "@/components/CameraScan";
import { unitLabel } from "@/lib/units";

const SHOWN = 60;
/** Категория, с которой работали в прошлый раз: кассир возвращается в неё же. */
let lastGroup = "";

/** «Список кодов»: категория, потом товар. Для товаров, которые нельзя отсканировать. */
export function CodeList<T extends CodedProduct & { sku: string; nameRu: string; salePriceAmd: number }>({ products, onPick, onClose }: {
  products: T[];
  onPick: (product: T) => void;
  onClose: () => void;
}) {
  const { t, locale } = useLocale();
  const [find, setFind] = useState("");
  const [groupId, setGroupId] = useState(lastGroup);
  const input = useRef<HTMLInputElement | null>(null);
  const groups = useMemo(() => tillCodeList(products), [products]);
  const open = groups.find(({ group }) => group.id === groupId) ?? groups[0];
  const needle = useDeferredValue(find).trim();
  const goods = useMemo(() => (needle ? searchGoods(needle, products).slice(0, SHOWN) : (open?.goods ?? [])), [needle, open, products]);
  const example = groups[0]?.goods[0] ? tillCodeOf(groups[0].goods[0]) : null;

  useEffect(() => {
    if (!isTouch()) input.current?.focus();
  }, []);

  return (
    <div className="modal-back codes-back" onClick={onClose}>
      <div className="codes" role="dialog" aria-modal="true" aria-label={t("codes.title")} onClick={(e: any) => e.stopPropagation()}>
        <div className="codes-head">
          <h2>{t("codes.title")}</h2>
          <input
            ref={input}
            value={find}
            autoComplete="off"
            placeholder={t("codes.find")}
            aria-label={t("codes.find")}
            onChange={(e: any) => setFind((e.target as HTMLInputElement).value)}
            onKeyDown={(e: any) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.stopPropagation();
              const found = findTyped(find, products);
              if (found.length === 1) onPick(found[0]!);
            }}
          />
          <button type="button" className="icon-btn" aria-label={t("common.close")} onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="codes-body">
          <div className={groups.length > 6 ? "codes-groups many" : "codes-groups"}>
            {groups.map(({ group, goods: own }) => (
              <button
                key={group.id}
                type="button"
                aria-pressed={!needle && group.id === open?.group.id}
                onClick={() => {
                  lastGroup = group.id;
                  setGroupId(group.id);
                  setFind("");
                }}
              >
                {tillGroupName(group, locale)}
                <span>{own.length}</span>
              </button>
            ))}
          </div>
          <div className="codes-goods" key={needle ? "find" : open?.group.id}>
            {goods.map((p) => (
              <button key={p.id} type="button" onClick={() => onPick(p)}>
                <b>{tillCodeOf(p)}</b>
                <span>{locale === "hy" ? p.nameHy : p.nameRu || p.nameHy}</span>
                <em>{formatAmdAmount(p.salePriceAmd)} ֏ / {unitLabel(p.unit, t)}</em>
              </button>
            ))}
            {goods.length === 0 ? <p>{t(needle ? "codes.none" : "codes.empty")}</p> : null}
          </div>
        </div>
        {example ? <p className="codes-tip">{t("codes.tip").replace("{code}", example)}</p> : null}
      </div>
    </div>
  );
}
