import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { findTyped, formatAmdAmount, searchGoods, tillCodeList, tillCodeOf, tillGroupName, type Locale } from "@marketpro/shared";
import { listenForScans } from "../devices/scanner";
import type { ProductRecord } from "../shared/types";
import { onPhone } from "./Camera";
import { dt, unitLabel } from "./i18n";
import { Icon } from "./Icon";

const SHOWN = 60;
/** Категория, с которой работали в прошлый раз: кассир возвращается в неё же. */
let lastGroup = "";

/** «Список кодов»: категория, потом товар. Для товаров, которые нельзя отсканировать. */
export function CodeList({ locale, products, onPick, onScan, onClose }: {
  locale: Locale;
  products: ProductRecord[];
  onPick: (product: ProductRecord) => void;
  onScan: (code: string) => void;
  onClose: () => void;
}) {
  const [find, setFind] = useState("");
  const [groupId, setGroupId] = useState(lastGroup);
  const input = useRef<HTMLInputElement>(null);
  const groups = useMemo(() => tillCodeList(products), [products]);
  const open = groups.find(({ group }) => group.id === groupId) ?? groups[0];
  const needle = useDeferredValue(find).trim();
  const goods = useMemo(() => (needle ? searchGoods(needle, products).slice(0, SHOWN) : (open?.goods ?? [])), [needle, open, products]);
  const example = groups[0]?.goods[0] ? tillCodeOf(groups[0].goods[0]) : null;

  useEffect(() => {
    if (!onPhone()) input.current?.focus();
  }, []);
  const latest = useRef(onScan);
  latest.current = onScan;
  useEffect(() => listenForScans((code) => latest.current(code), () => false), []);

  return (
    <div className="modal codes-back" onClick={onClose}>
      <div className="codes" role="dialog" aria-modal="true" aria-label={dt(locale, "codes.title")} onClick={(e) => e.stopPropagation()}>
        <div className="codes-head">
          <h2>{dt(locale, "codes.title")}</h2>
          <input
            ref={input}
            value={find}
            autoComplete="off"
            placeholder={dt(locale, "codes.find")}
            aria-label={dt(locale, "codes.find")}
            onChange={(e) => setFind(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.stopPropagation();
              const found = findTyped(find, products);
              if (found.length === 1) onPick(found[0]!);
            }}
          />
          <button data-back className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={onClose}><Icon name="close" /></button>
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
                <em>{formatAmdAmount(p.salePriceAmd)} ֏ / {unitLabel(locale, p.unit)}</em>
              </button>
            ))}
            {goods.length === 0 ? <p>{dt(locale, needle ? "codes.none" : "codes.empty")}</p> : null}
          </div>
        </div>
        {example ? <p className="codes-tip">{dt(locale, "codes.tip").replace("{code}", example)}</p> : null}
      </div>
    </div>
  );
}
