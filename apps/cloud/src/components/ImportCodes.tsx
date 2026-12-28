"use client";

import { useState } from "react";
import { useLocale } from "@/components/LocaleProvider";
import type { CodelessRow, LineCodes } from "@/lib/product-import";
import { AtgField } from "./AtgField";

const PAGE = 100;

/** Строки файла без кода ԱՏԳ: подходящий код уже выбран по названию, человек проверяет и загружает файл. */
export function ImportCodes({ rows, busy, source, onSubmit, onCancel }: {
  rows: CodelessRow[];
  busy: boolean;
  source?: string;
  onSubmit: (codes: LineCodes) => void;
  onCancel: () => void;
}) {
  const { t, locale } = useLocale();
  const [codes, setCodes] = useState<LineCodes>(() => Object.fromEntries(rows.flatMap((r) => (r.suggestions[0] ? [[r.line, r.suggestions[0].code]] : []))));
  const [custom, setCustom] = useState<Record<number, boolean>>(() => Object.fromEntries(rows.filter((r) => r.suggestions.length === 0).map((r) => [r.line, true])));
  const [shown, setShown] = useState(PAGE);
  const missing = rows.filter((r) => !/^\d{4}$|^\d{2}\.\d{2}$/.test((codes[r.line] ?? "").trim())).length;
  // строки без подсказки первыми: их нужно заполнить руками
  const ordered = [...rows].sort((a, b) => Number(a.suggestions.length > 0) - Number(b.suggestions.length > 0) || a.line - b.line);
  const set = (line: number, code: string) => setCodes((prev) => ({ ...prev, [line]: code }));

  return (
    <section className="card import-codes">
      <h3>{t("import.codesTitle")}</h3>
      <p className="muted">{t("import.codesHint")}</p>
      <div className="import-rows">
        {ordered.slice(0, shown).map((row) => (
          <div key={row.line} className="import-row">
            <span>
              <b>{(locale === "hy" ? row.nameHy : row.nameRu) || row.nameHy}</b>
              <span className="muted small">
                {t("stock.importLine")} {row.line}
                {row.given ? ` · ${t("import.inFile")} ${row.given}` : ""}
              </span>
            </span>
            {custom[row.line] ? (
              <AtgField source={source} value={codes[row.line] ?? ""} nameHy={row.nameHy} nameRu={row.nameRu} onChange={(code) => set(row.line, code)} />
            ) : (
              <label className="field">
              <select
                aria-label={t("products.adg")}
                value={codes[row.line] ?? ""}
                onChange={(e: { target: HTMLSelectElement }) => {
                  if (e.target.value === "other") {
                    setCustom((prev) => ({ ...prev, [row.line]: true }));
                    set(row.line, "");
                  } else set(row.line, e.target.value);
                }}
              >
                {row.suggestions.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} · {(locale === "hy" ? s.nameHy : s.nameRu) || s.nameHy}
                  </option>
                ))}
                <option value="other">{t("import.otherCode")}</option>
              </select>
              </label>
            )}
          </div>
        ))}
      </div>
      {rows.length > shown ? (
        <button type="button" className="btn btn-ghost" onClick={() => setShown(shown + PAGE)}>
          {t("import.more")} ({rows.length - shown})
        </button>
      ) : null}
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy || missing > 0} onClick={() => onSubmit(codes)}>
          {busy ? t("common.loading") : t("import.confirm")}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>
          {t("products.cancel")}
        </button>
        {missing > 0 ? <span className="muted small">{t("import.missing")} {missing}</span> : null}
      </div>
    </section>
  );
}
