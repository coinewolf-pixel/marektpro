import { useEffect, useState } from "react";
import { problemAreaText, problemText } from "@marketpro/hdm-protocol";
import { formatAmdAmount, type Locale } from "@marketpro/shared";
import type { TillProblem } from "../shared/types";
import { dt } from "./i18n";

function when(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Журнал ошибок: что не получилось на кассе и что с этим сделать. */
export function ProblemsView({ locale }: { locale: Locale }) {
  const [rows, setRows] = useState<TillProblem[] | null>(null);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    void window.marketpro.listProblems().then(setRows).catch(() => setRows([]));
  }, []);

  async function copy(row: TillProblem) {
    await navigator.clipboard.writeText(`${row.createdAt} · ${row.area} · ${row.message}`).catch(() => undefined);
    setCopied(row.id);
    window.setTimeout(() => setCopied((id) => (id === row.id ? "" : id)), 1600);
  }

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h2>{dt(locale, "tab.problems")}</h2>
          <span className="muted">{dt(locale, "problems.sub")}</span>
        </div>
      </div>
      {rows?.length === 0 ? <div className="empty">{dt(locale, "problems.empty")}</div> : null}
      <div className="problems">
        {rows?.map((row) => (
          <article key={row.id} className="problem">
            <header>
              <b>{problemAreaText(locale, row.area)}{row.amountAmd ? ` · ${formatAmdAmount(row.amountAmd)} ֏` : ""}</b>
              <span className="muted">
                {row.times > 1 ? `× ${row.times} · ` : ""}{when(row.lastAt)}{row.userName ? ` · ${row.userName}` : ""}
              </span>
            </header>
            <p>{problemText(locale, row.message)}</p>
            <details>
              <summary>{dt(locale, "problems.details")}</summary>
              <pre className="device-log">{row.message}</pre>
              <button onClick={() => void copy(row)}>{dt(locale, copied === row.id ? "hw.copied" : "problems.copy")}</button>
            </details>
          </article>
        ))}
      </div>
    </div>
  );
}
