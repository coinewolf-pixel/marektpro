import { useEffect, useRef, useState } from "react";
import { classifierMenu, tillGroup, tillGroupName, type Locale } from "@marketpro/shared";
import type { ClassifierHit } from "../shared/types.js";
import { dt } from "./i18n";

/**
 * Код ԱՏԳ товара: подбирается по названию одним нажатием, ищется по цифрам и обычным словам,
 * а выбранный код сразу показывает своё официальное название. Работает без интернета.
 */
const NOTHING: readonly ClassifierHit[] = [];

export function AtgField({ locale, value, nameHy, nameRu, near = NOTHING, onChange, onValid }: {
  locale: Locale;
  value: string;
  nameHy: string;
  nameRu: string;
  /** Коды других товаров этой фирмы: показываем, если название ничего не подсказало. */
  near?: readonly ClassifierHit[];
  onChange: (code: string) => void;
  /** Код есть в официальном списке: без этого товар не сохраняется. */
  onValid: (valid: boolean) => void;
}) {
  const [hits, setHits] = useState<ClassifierHit[]>([]);
  const [suggested, setSuggested] = useState<ClassifierHit[]>([]);
  const [chosen, setChosen] = useState<ClassifierHit | null>(null);
  const [wrong, setWrong] = useState(false);
  /** Код, который подходит названию лучше выбранного. */
  const [better, setBetter] = useState<ClassifierHit | null>(null);
  const [groupId, setGroupId] = useState("");
  const seq = useRef(0);
  const title = (hit: ClassifierHit) => (locale === "hy" ? hit.nameHy : hit.nameRu) || hit.nameHy;
  const code = value.trim();
  const full = /^\d{4}$|^\d{2}\.\d{2}$/.test(code);

  useEffect(() => {
    if (code || (nameHy.trim().length < 3 && nameRu.trim().length < 3)) {
      setSuggested([]);
      return;
    }
    const timer = setTimeout(() => void window.marketpro.suggestClassifiers(nameHy, nameRu).then(setSuggested), 200);
    return () => clearTimeout(timer);
  }, [code, nameHy, nameRu]);

  useEffect(() => {
    if (!full) {
      setChosen(null);
      setWrong(false);
      onValid(false);
      return;
    }
    let live = true;
    void window.marketpro.searchClassifiers(code).then((items) => {
      if (!live) return;
      const exact = items.find((i) => i.code === code) ?? null;
      setChosen(exact);
      setWrong(exact === null);
      onValid(exact !== null);
    });
    return () => {
      live = false;
    };
  }, [code, full]);

  // выбранный код противоречит названию: так сигареты получали код корма для скота
  useEffect(() => {
    setBetter(null);
    if (!full || (nameHy.trim().length < 3 && nameRu.trim().length < 3)) return;
    let live = true;
    const timer = setTimeout(() => void window.marketpro.checkClassifier(code, nameHy, nameRu).then((hit) => live && setBetter(hit)), 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [code, full, nameHy, nameRu]);

  const type = (text: string) => {
    onChange(text);
    const turn = ++seq.current;
    if (text.trim().length < 2) return setHits([]);
    void window.marketpro.searchClassifiers(text).then((items) => {
      if (turn === seq.current) setHits(items.length === 1 && items[0]!.code === text.trim() ? [] : items);
    });
  };
  const pick = (hit: ClassifierHit) => {
    seq.current += 1;
    setHits([]);
    onChange(hit.code);
  };
  const list = (items: readonly ClassifierHit[], className: string) => (
    <div className={className}>
      {items === suggested && <span className="muted">{dt(locale, "atg.suggested")}</span>}
      {items === near && <span className="muted">{dt(locale, "atg.near")}</span>}
      {items.map((hit) => (
        <button key={hit.code} type="button" onClick={() => pick(hit)}><b>{hit.code}</b> {title(hit)}</button>
      ))}
    </div>
  );

  return (
    <div className="atg span2">
      <label>{dt(locale, "products.adg")}
        <input value={value} autoComplete="off" placeholder={dt(locale, "atg.placeholder")} aria-invalid={wrong} onChange={(e) => type(e.target.value)} />
      </label>
      {chosen && hits.length === 0 && <span className={better ? "atg-name off" : "atg-name"}>{title(chosen)}</span>}
      {chosen && hits.length === 0 && <span className="muted">{dt(locale, "sections.one")}: {tillGroupName(tillGroup(chosen.code), locale)}</span>}
      {wrong && <span className="error">{dt(locale, "error.invalidAtg")}</span>}
      {better && !wrong && hits.length === 0 && (
        <div className="atg-list doubt" role="alert">
          <b>{dt(locale, "atg.doubt")}</b>
          <button type="button" onClick={() => pick(better)}><b>{better.code}</b> {title(better)}</button>
        </div>
      )}
      {suggested.length > 0 && hits.length === 0 && list(suggested, "atg-list")}
      {!code && suggested.length === 0 && near.length > 0 && hits.length === 0 && list(near, "atg-list")}
      {hits.length > 0 && list(hits, "atg-list scroll")}
      {!code && (
        <>
          <select value={groupId} aria-label={dt(locale, "atg.byGroup")} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">{dt(locale, "atg.byGroup")}</option>
            {classifierMenu(locale).map(({ group }) => <option key={group.id} value={group.id}>{tillGroupName(group, locale)}</option>)}
          </select>
          {groupId && (
            <div className="atg-list scroll">
              {classifierMenu(locale).find(({ group }) => group.id === groupId)?.items.map((item) => (
                <button key={item.code} type="button" onClick={() => onChange(item.code)}><b>{item.code}</b> {item.words}</button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
