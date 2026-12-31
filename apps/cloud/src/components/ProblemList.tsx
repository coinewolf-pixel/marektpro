"use client";

import { useCallback, useEffect, useState } from "react";
import { problemAreaText, problemText } from "@marketpro/hdm-protocol";
import { formatAmdAmount, tillName } from "@marketpro/shared";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { useLocale } from "@/components/LocaleProvider";
import { formatDateTime } from "@/lib/format";
import type { SiteError } from "@/lib/site-errors";
import type { TillProblemRow } from "@/lib/till-problems";

type Row = TillProblemRow & { place: string; phone?: string };

/** Ошибки касс словами: что случилось, где и что сделать. Одна страница и для магазина, и для владельца платформы. */
export function ProblemList({ source }: { source: string }) {
  const { t, locale } = useLocale();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [site, setSite] = useState<SiteError[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(source).catch(() => null);
    setFailed(!res?.ok);
    if (!res?.ok) return;
    const data = (await res.json()) as { problems: Row[]; site?: SiteError[] };
    setRows(data.problems);
    setSite(data.site ?? []);
  }, [source]);

  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  if (!rows) return <p className={failed ? "error" : "muted"}>{t(failed ? "error.network" : "common.loading")}</p>;
  if (rows.length === 0 && site.length === 0) return <div className="card empty">{t("problems.empty")}</div>;
  return (
    <div className="problems">
      {site.length > 0 ? (
        <details className="card problem">
          <summary>
            <b>{t("problems.site")}</b> · {site.length}
          </summary>
          {site.map((row) => (
            <p key={`${row.at}${row.path}`}>
              <span className="muted">
                {formatDateTime(row.at)} · {row.path}
                {row.count > 1 ? ` · ×${row.count}` : ""}
                {row.digest ? ` · № ${row.digest}` : ""}
              </span>
              <br />
              {row.message}
            </p>
          ))}
        </details>
      ) : null}
      {rows.map((row) => (
        <article key={row.id} className="card problem">
          <header>
            <b>
              {problemAreaText(locale, row.area)}
              {row.amountAmd ? ` · ${formatAmdAmount(row.amountAmd)} ${t("common.amd")}` : ""}
            </b>
            <span className="muted">{[formatDateTime(row.at), tillName(row.place, locale), row.userName].filter(Boolean).join(" · ")}</span>
          </header>
          <p>{problemText(locale, row.message)}</p>
          {row.phone ? <p className="muted">{row.phone}</p> : null}
          <details>
            <summary>{t("problems.details")}</summary>
            <pre>{row.message}</pre>
          </details>
        </article>
      ))}
    </div>
  );
}
