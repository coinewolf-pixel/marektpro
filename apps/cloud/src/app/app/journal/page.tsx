"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import { PeriodPicker } from "@/components/PeriodPicker";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { ACTION_GROUPS, type ActionGroup, type ActionKind } from "@/lib/action-kinds";
import { formatDateTime } from "@/lib/format";
import type { JournalRow } from "@/lib/journal";
import { changeText, noteText, signed, titleText } from "@/lib/journal-text";
import { periodOf, type Period, type PeriodId } from "@/lib/period";

const PRESETS: PeriodId[] = ["today", "yesterday", "week", "month"];
const GROUPS = Object.keys(ACTION_GROUPS) as ActionGroup[];

export default function JournalPage() {
  const { t, locale } = useLocale();
  const [preset, setPreset] = useState<PeriodId | null>("week");
  const [period, setPeriod] = useState<Period>(() => periodOf("week"));
  const [group, setGroup] = useState<ActionGroup | "">("");
  const [who, setWho] = useState("");
  const [data, setData] = useState<{ rows: JournalRow[]; cut: boolean } | null>(null);
  const [error, setError] = useState("");
  const valid = Boolean(period.from && period.to && period.from <= period.to);
  const query = `from=${period.from}&to=${period.to}&locale=${locale}`;

  const load = useCallback(async () => {
    if (!valid) return setError(t("rep.badPeriod"));
    const res = await fetch(`/api/journal?${query}`).catch(() => null);
    setError(res?.ok ? "" : t(res?.status === 400 ? "rep.badPeriod" : "error.network"));
    if (res?.ok) setData(await res.json());
  }, [query, valid, t]);
  useEffect(() => {
    void load();
  }, [load]);
  useAutoRefresh(load);

  const people = useMemo(() => [...new Map((data?.rows ?? []).flatMap((r) => (r.whoId && r.who ? [[r.whoId, r.who] as const] : [])))].sort((a, b) => a[1].localeCompare(b[1])), [data]);
  const rows = (data?.rows ?? []).filter((r) => (!group || (ACTION_GROUPS[group] as readonly ActionKind[]).includes(r.kind)) && (!who || r.whoId === who));
  const { visible, left, more } = useMoreRows(rows, `${group}:${who}:${query}`);

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("app.journal")}</h1>
        <a className={`btn btn-ghost ${valid ? "" : "disabled"}`} href={valid ? `/api/journal?format=xlsx&group=${group}&who=${who}&${query}` : undefined} download>
          <Icon name="reports" size={18} /> Excel
        </a>
      </div>
      <PeriodPicker presets={PRESETS} preset={preset} period={period} onChange={(next, id) => { setPeriod(next); setPreset(id); }} />
      <div className="journal-filter">
        <div className="chips" role="group" aria-label={t("jr.what")}>
          {(["", ...GROUPS] as const).map((id) => (
            <button key={id} type="button" className={group === id ? "active" : ""} aria-pressed={group === id} onClick={() => setGroup(id)}>
              {t(id ? `jg.${id}` : "jg.all")}
            </button>
          ))}
        </div>
        <label className="field">
          <select aria-label={t("jr.who")} value={who} onChange={(e: any) => setWho(e.target.value)}>
          <option value="">{t("jr.everyone")}</option>
          {people.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
          </select>
        </label>
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
      {!data && !error ? <p className="muted">{t("common.loading")}</p> : null}
      {data?.cut ? <p className="banner warn">{t("jr.cut")}</p> : null}
      {data && rows.length === 0 ? <div className="card empty">{t("jr.empty")}</div> : null}
      {rows.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table stack journal">
              <thead>
                <tr>
                  <th>{t("jr.what")}</th>
                  <th>{t("jr.at")}</th>
                  <th>{t("jr.who")}</th>
                  <th className="num">{t("sup.amount")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const place = [row.branch, row.who ? row.till : ""].filter(Boolean).join(", ");
                  return (
                    <tr key={row.id}>
                      <td>
                        <b>{t(`jr.${row.kind}`)}</b>
                        <div>{titleText(row, t)}</div>
                        {row.changes.map((change) => (
                          <div key={change.field} className="muted">{changeText(change, t)}</div>
                        ))}
                        {row.note ? <div className={row.kind === "shift_close" ? "warn-text" : "muted"}>{noteText(row, t)}</div> : null}
                      </td>
                      <td data-label={t("jr.at")}>{formatDateTime(row.at)}</td>
                      <td data-label={t("jr.who")}>
                        {row.who || row.till || "—"}
                        {place ? <div className="muted small">{place}</div> : null}
                      </td>
                      <td data-label={t("sup.amount")} className="num">{row.amountAmd === null ? "—" : signed(row.amountAmd)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <MoreButton left={left} onClick={more} />
        </>
      ) : null}
      <p className="muted">{t("jr.hint")}</p>
    </div>
  );
}
