"use client";

import { useEffect, useRef, useState } from "react";
import { classifierMenu, tillGroup, tillGroupName } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";

export interface AtgHit {
  code: string;
  nameHy: string;
  nameRu: string;
}

const fetchHits = (source: string, query: string) =>
  fetch(`${source}?${query}`)
    .then((r) => (r.ok ? r.json() : { items: [] }))
    .then((d: { items: AtgHit[] }) => d.items)
    .catch(() => [] as AtgHit[]);

const NOTHING: readonly AtgHit[] = [];

/**
 * Код ԱՏԳ товара: подбирается по названию одним нажатием, ищется по цифрам и обычным словам,
 * а выбранный код сразу показывает своё официальное название.
 */
export function AtgField({ value, nameHy, nameRu, onChange, near = NOTHING, source = "/api/classifiers" }: {
  value: string;
  nameHy: string;
  nameRu: string;
  onChange: (code: string) => void;
  /** Коды других товаров этой фирмы: показываем, если название ничего не подсказало. */
  near?: readonly AtgHit[];
  /** Администратор ищет через свой адрес: у него нет магазина. */
  source?: string;
}) {
  const { t, locale } = useLocale();
  const load = (query: string) => fetchHits(source, query);
  const [hits, setHits] = useState<AtgHit[]>([]);
  const [suggested, setSuggested] = useState<AtgHit[]>([]);
  const [chosen, setChosen] = useState<AtgHit | null>(null);
  const [checked, setChecked] = useState(true);
  /** Код, который подходит названию лучше выбранного. */
  const [better, setBetter] = useState<AtgHit | null>(null);
  const [groupId, setGroupId] = useState("");
  const seq = useRef(0);
  const title = (hit: AtgHit) => (locale === "hy" ? hit.nameHy : hit.nameRu) || hit.nameHy;
  const code = value.trim();
  const full = /^\d{4}$|^\d{2}\.\d{2}$/.test(code);
  const offered = suggested.length > 0 || code ? suggested : near;

  // подсказка по названию: пока код не выбран
  useEffect(() => {
    if (code || (nameHy.trim().length < 3 && nameRu.trim().length < 3)) {
      setSuggested([]);
      return;
    }
    const timer = setTimeout(() => {
      void load(`name=${encodeURIComponent(nameHy)}&nameRu=${encodeURIComponent(nameRu)}`).then(setSuggested);
    }, 250);
    return () => clearTimeout(timer);
  }, [code, nameHy, nameRu]);

  // название выбранного кода, в том числе у уже сохранённого товара
  useEffect(() => {
    if (!full) {
      setChosen(null);
      setChecked(true);
      return;
    }
    if (chosen?.code === code) return;
    setChecked(true);
    let live = true;
    void load(`q=${encodeURIComponent(code)}`).then((items) => {
      if (!live) return;
      const exact = items.find((i) => i.code === code) ?? null;
      setChosen(exact);
      setChecked(exact !== null);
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
    const timer = setTimeout(() => {
      void load(`name=${encodeURIComponent(nameHy)}&nameRu=${encodeURIComponent(nameRu)}&code=${encodeURIComponent(code)}`).then((items) => {
        if (live) setBetter(items[0] ?? null);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [code, full, nameHy, nameRu]);

  function type(text: string) {
    onChange(text);
    const turn = ++seq.current;
    if (text.trim().length < 2) return setHits([]);
    void load(`q=${encodeURIComponent(text)}`).then((items) => {
      if (turn === seq.current) setHits(items.length === 1 && items[0]!.code === text.trim() ? [] : items);
    });
  }

  function pick(hit: AtgHit) {
    seq.current += 1;
    setChosen(hit);
    setChecked(true);
    setHits([]);
    onChange(hit.code);
  }

  return (
    <div className="field atg">
      <label>
        {t("products.adg")}
        <input
          value={value}
          autoComplete="off"
          placeholder={t("atg.placeholder")}
          required
          aria-invalid={!checked}
          onChange={(e: { target: HTMLInputElement }) => type(e.target.value)}
        />
      </label>
      {chosen && hits.length === 0 ? <span className={better ? "atg-name off" : "atg-name"}>{title(chosen)}</span> : null}
      {chosen && hits.length === 0 ? <span className="muted small">{t("sections.one")}: {tillGroupName(tillGroup(chosen.code), locale)}</span> : null}
      {checked ? null : <span className="error small">{t("products.pickAdg")}</span>}
      {better && checked && hits.length === 0 ? (
        <div className="atg-list doubt" role="alert">
          <b>{t("atg.doubt")}</b>
          <button type="button" onClick={() => pick(better)}>
            <b>{better.code}</b> {title(better)}
          </button>
        </div>
      ) : null}
      {offered.length > 0 && hits.length === 0 ? (
        <div className="atg-list">
          <span className="muted small">{t(suggested.length > 0 ? "atg.suggested" : "atg.near")}</span>
          {offered.map((hit) => (
            <button key={hit.code} type="button" onClick={() => pick(hit)}>
              <b>{hit.code}</b> {title(hit)}
            </button>
          ))}
        </div>
      ) : null}
      {hits.length > 0 ? (
        <div className="atg-list scroll">
          {hits.map((hit) => (
            <button key={hit.code} type="button" onClick={() => pick(hit)}>
              <b>{hit.code}</b> {title(hit)}
            </button>
          ))}
        </div>
      ) : null}
      {code ? null : (
        <>
          <select value={groupId} aria-label={t("atg.byGroup")} onChange={(e: { target: HTMLSelectElement }) => setGroupId(e.target.value)}>
            <option value="">{t("atg.byGroup")}</option>
            {classifierMenu(locale).map(({ group }) => (
              <option key={group.id} value={group.id}>
                {tillGroupName(group, locale)}
              </option>
            ))}
          </select>
          {groupId ? (
            <div className="atg-list scroll">
              {classifierMenu(locale)
                .find(({ group }) => group.id === groupId)
                ?.items.map((item) => (
                  <button key={item.code} type="button" onClick={() => onChange(item.code)}>
                    <b>{item.code}</b> {item.words}
                  </button>
                ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
