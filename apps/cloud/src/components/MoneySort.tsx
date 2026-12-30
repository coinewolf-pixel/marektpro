"use client";

import { useState } from "react";
import { formatAmdAmount } from "@marketpro/shared";
import { Icon } from "@/components/Icon";
import { useLocale } from "@/components/LocaleProvider";
import { MoreButton, useMoreRows } from "@/components/MoreRows";
import type { CloudI18nKey } from "@/lib/i18n";
import type { Decision, OpenMoneyLine } from "@/lib/money";
import { EXPENSE_KINDS, isExpenseKind, kindKey } from "@/lib/money-kinds";
import { STATEMENT_ROLES, statementDay, type BankOut, type StatementColumns, type StatementRole, type StatementTotals } from "@/lib/money-statement";

interface Preview {
  columns: StatementColumns;
  ready: boolean;
  head: string[];
  sample: string[][];
  lines: BankOut[];
  totals: StatementTotals;
  fresh: number;
}

const ROLE_KEYS: Record<StatementRole, CloudI18nKey> = { day: "mon.colDay", out: "mon.colOut", in: "mon.colIn", amount: "mon.colAmount", party: "mon.colParty", details: "mon.colDetails" };
const day = (value: string) => value.split("-").reverse().join(".");

/** Дату Excel хранит числом: показываем её датой. */
const sampleOf = (cell: string | undefined, role: StatementRole) => (role === "day" && cell && statementDay(cell) ? day(statementDay(cell)!) : cell);

/** Выписка банка и изъятия из кассы: на что ушли деньги, решает человек, программа только подсказывает. */
export function MoneySort({ lines, suppliers, send, onSaved }: { lines: OpenMoneyLine[]; suppliers: string[]; send: (body: object) => Promise<string>; onSaved: () => Promise<void> }) {
  const { t } = useLocale();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Record<string, Partial<Decision>>>({});
  const { visible, left, more } = useMoreRows(lines, "");
  const money = (n: number) => `${formatAmdAmount(n)} ${t("common.amd")}`;

  async function upload(chosen: File, columns?: StatementColumns, save = false) {
    const form = new FormData();
    form.append("file", chosen);
    if (columns) form.append("columns", JSON.stringify(columns));
    if (save) form.append("save", "1");
    setBusy(true);
    setError("");
    const res = await fetch("/api/money/statement", { method: "POST", body: form }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError(t(res ? "mon.format" : "error.network"));
    if (save) {
      setFile(null);
      setPreview(null);
      return onSaved();
    }
    setFile(chosen);
    setPreview((await res.json()) as Preview);
  }

  const answerOf = (line: OpenMoneyLine): Partial<Decision> => picked[line.key] ?? line.hint ?? {};
  const ready = (line: OpenMoneyLine) => {
    const said = answerOf(line);
    return said.to === "skip" || (said.to === "expense" && Boolean(said.kind)) || (said.to === "supplier" && Boolean(said.supplier?.trim()));
  };
  const choice = (said: Partial<Decision>) => (said.to === "expense" ? (said.kind ?? "") : (said.to ?? ""));
  const pick = (line: OpenMoneyLine, value: string) =>
    setPicked((prev) => ({ ...prev, [line.key]: isExpenseKind(value) ? { to: "expense", kind: value } : value === "supplier" ? { to: "supplier", supplier: line.hint?.supplier ?? "" } : value === "skip" ? { to: "skip" } : {} }));

  async function record(chosen: OpenMoneyLine[]) {
    const decisions = chosen.filter(ready).map((line) => ({ key: line.key, ...answerOf(line) }));
    if (decisions.length === 0 || busy) return;
    setBusy(true);
    setError(await send({ action: "decide", decisions }));
    setBusy(false);
  }
  const chosen = visible.filter(ready);

  return (
    <>
      <div className="receive-intro">
        <p className="muted">{t("mon.openHint")}</p>
        <label className={`btn btn-primary einvoice-open ${busy ? "busy" : ""}`}>
          <Icon name="receipts" size={18} /> {t("mon.open")}
          <input
            type="file"
            accept=".xlsx,.csv,.xls,.txt"
            disabled={busy}
            onChange={(e: { target: HTMLInputElement }) => {
              const chosenFile = e.target.files?.[0];
              if (chosenFile) void upload(chosenFile);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}

      {preview && file ? (
        <section className="card statement-check">
          <h2>{t("mon.check")}</h2>
          {preview.ready ? (
            <div className="stats">
              <div className="stat main">
                <span>{t("mon.outs")}: {preview.totals.outCount}</span>
                <b>{money(preview.totals.outAmd)}</b>
              </div>
              <div className="stat">
                <span>{t("mon.ins")}: {preview.totals.inCount}</span>
                <b>{money(preview.totals.inAmd)}</b>
              </div>
              <div className="stat">
                <span>{t("mon.fresh")}</span>
                <b>{preview.fresh}</b>
              </div>
            </div>
          ) : (
            <p className="banner warn">{t("mon.noColumns")}</p>
          )}
          {preview.lines.length > 0 ? (
            <ul className="statement-lines">
              {preview.lines.slice(0, 4).map((line, i) => (
                <li key={i}>
                  <span className="muted">{day(line.day)}</span>
                  <span className="grow">{[line.party, line.details].filter(Boolean).join(" · ") || "—"}</span>
                  <b>{money(line.amountAmd)}</b>
                </li>
              ))}
            </ul>
          ) : null}
          <details open={!preview.ready}>
            <summary>{t("mon.columns")}</summary>
            <p className="muted small">{t("mon.columnsHint")}</p>
            <div className="statement-columns">
              {STATEMENT_ROLES.map((role) => (
                <label key={role} className="field">
                  {t(ROLE_KEYS[role])}
                  <select
                    value={preview.columns[role] ?? ""}
                    disabled={busy}
                    onChange={(e: any) => void upload(file, { ...preview.columns, [role]: e.target.value === "" ? null : Number(e.target.value) })}
                  >
                    <option value="">{t("mon.colNone")}</option>
                    {preview.head.map((head, i) => (
                      <option key={i} value={i}>
                        {[`${i + 1}. ${head}`.trim(), sampleOf(preview.sample.map((row) => row[i]).find(Boolean), role)].filter(Boolean).join(": ").slice(0, 60)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>
          <p className="muted small">{t("mon.insHint")}</p>
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy || !preview.ready || preview.fresh === 0} onClick={() => void upload(file, preview.columns, true)}>
              {busy ? t("common.loading") : `${t("mon.save")}: ${preview.fresh}`}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setPreview(null)}>
              {t("common.cancel")}
            </button>
          </div>
        </section>
      ) : null}

      {lines.length === 0 ? (
        <div className="card empty">{t("mon.sortEmpty")}</div>
      ) : (
        <>
          <div className="receive-intro">
            <p className="muted">{t("mon.sortHint")}</p>
            {chosen.length > 1 ? (
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void record(chosen)}>
                {t("mon.recordAll")}: {chosen.length}
              </button>
            ) : null}
          </div>
          <datalist id="money-suppliers">
            {suppliers.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <div className="money-lines">
            {visible.map((line) => {
              const said = answerOf(line);
              return (
                <article key={line.key} className="card money-line">
                  <div className="grow">
                    <b>{line.party || line.details || t(line.source === "bank" ? "mon.fromBank" : "mon.fromTill")}</b>
                    <div className="muted small">{[day(line.day), t(line.source === "bank" ? "mon.fromBank" : "mon.fromTill"), line.party ? line.details : ""].filter(Boolean).join(" · ")}</div>
                    {line.already ? <span className="tag warn">{t("mon.already").replace("{day}", day(line.already))}</span> : null}
                  </div>
                  <strong>{money(line.amountAmd)}</strong>
                  <div className="money-choice">
                    <select aria-label={t("mon.kind")} value={choice(said)} onChange={(e: any) => pick(line, e.target.value)}>
                      <option value="">{t("mon.choose")}</option>
                      <option value="supplier">{t("mon.toSupplier")}</option>
                      {EXPENSE_KINDS.map((id) => (
                        <option key={id} value={id}>
                          {t(kindKey(id))}
                        </option>
                      ))}
                      <option value="skip">{t("mon.toSkip")}</option>
                    </select>
                    {said.to === "supplier" ? (
                      <input
                        list="money-suppliers"
                        maxLength={120}
                        aria-label={t("mon.supplierName")}
                        placeholder={t("mon.supplierName")}
                        value={said.supplier ?? ""}
                        onChange={(e: any) => setPicked((prev) => ({ ...prev, [line.key]: { to: "supplier", supplier: e.target.value } }))}
                      />
                    ) : null}
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy || !ready(line)} onClick={() => void record([line])}>
                      {t("mon.record")}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          <MoreButton left={left} onClick={more} />
        </>
      )}
    </>
  );
}
