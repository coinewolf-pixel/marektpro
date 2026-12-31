"use client";

import { Fragment, useMemo, useState } from "react";
import { ALL_SECTIONS, formatAmdAmount, sectionHead, sectionView, tillGroupName, type Section, type SectionPick } from "@marketpro/shared";
import { useLocale } from "./LocaleProvider";

/** Разделы списка товаров: какие есть, какой выбран и что в нём лежит. */
export function useSections<T extends { adgCode: string; nameHy: string; nameRu: string }>(products: T[]) {
  const { locale } = useLocale();
  const [chosen, choose] = useState<SectionPick>(ALL_SECTIONS);
  const view = useMemo(() => sectionView(products, chosen, locale), [products, chosen, locale]);
  return { ...view, choose, key: `${view.pick.group}/${view.pick.code}` };
}

/**
 * Разделы магазина. На широком экране колонка слева, виды товара раскрыты под своим разделом;
 * на телефоне строка кнопок, виды второй строкой. Магазину с одним разделом сразу показываем виды.
 */
export function SectionList({ sections, pick, total, onPick }: { sections: readonly Section[]; pick: SectionPick; total: number; onPick: (pick: SectionPick) => void }) {
  const { t, locale } = useLocale();
  const only = sections.length === 1 ? sections[0]! : null;
  const open = only ?? sections.find(({ group }) => group.id === pick.group);
  if (sections.length === 0 || (only && only.kinds.length < 2)) return null;
  const choose = (from: HTMLElement, next: SectionPick) => {
    onPick(next);
    // выбрали раздел из середины длинного списка: показываем его начало
    const list = from.closest(".with-sections");
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: "start" });
  };
  const button = (active: boolean, name: string, count: number, next: SectionPick) => (
    <button key={`${next.group}/${next.code}`} type="button" className={active ? "active" : ""} aria-pressed={active} onClick={(event) => choose(event.currentTarget, next)}>
      {name} <span>{formatAmdAmount(count)}</span>
    </button>
  );
  const kinds = (place: string) =>
    open && open.kinds.length > 1 ? (
      <div className={`kinds ${place}`}>{open.kinds.map((kind) => button(pick.code === kind.code, kind.name, kind.count, { group: open.group.id, code: pick.code === kind.code ? "" : kind.code }))}</div>
    ) : null;
  return (
    <nav className="sections" aria-label={t("sections.title")}>
      <div className="groups">
        {button(!pick.group, t("sections.all"), total, ALL_SECTIONS)}
        {only
          ? kinds("inside")
          : sections.map(({ group, count }) => (
              <Fragment key={group.id}>
                {button(pick.group === group.id && !pick.code, tillGroupName(group, locale), count, { group: group.id, code: "" })}
                {open?.group.id === group.id ? kinds("inside") : null}
              </Fragment>
            ))}
      </div>
      {kinds("below")}
    </nav>
  );
}

/** Строка-заголовок, если с этого товара начинается другой раздел. */
export function SectionRow({ product, before, pick, sections, columns }: { product: { adgCode: string }; before?: { adgCode: string }; pick: SectionPick; sections: readonly Section[]; columns: number }) {
  const { locale } = useLocale();
  const head = sectionHead(product, pick, sections, locale);
  if (before && sectionHead(before, pick, sections, locale).id === head.id) return null;
  return (
    <tr className="section-row">
      <th scope="rowgroup" colSpan={columns}>
        {head.name} <span className="count">{formatAmdAmount(head.count)}</span>
      </th>
    </tr>
  );
}
