"use client";

import { useState } from "react";
import { searchGoods } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import type { CabinetProduct } from "@/components/ProductDrawer";

/** Товар по названию или коду. `onNew`: чего нет в списке, можно завести сразу. */
export function GoodsSearch({ goods, label, newLabel, onPick, onNew }: { goods: CabinetProduct[]; label: string; newLabel?: string; onPick: (id: string) => void; onNew?: (text: string) => void }) {
  const { t, locale } = useLocale();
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
          {onNew ? (
            <button type="button" onClick={() => done(() => onNew(text))}>
              <b>
                + {newLabel} «{text}»
              </b>
            </button>
          ) : found.length === 0 ? <p className="muted small">{t("products.notFound")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
