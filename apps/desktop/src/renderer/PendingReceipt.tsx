import { useEffect, useRef, useState } from "react";
import { formatAmdAmount, type Locale } from "@marketpro/shared";
import type { PendingFiscal } from "../shared/types";
import { dt } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

/**
 * ՀԴՄ не ответил, вышел ли чек. Сначала спрашиваем сам аппарат, и только если он не знает — кассира:
 * чек на бумаге он видит. Продажа не теряется и не печатается второй раз.
 */
export function PendingReceipt({ locale, job, onDone, onLater }: { locale: Locale; job: PendingFiscal; onDone: (left: PendingFiscal[], printed: boolean) => void; onLater: () => void }) {
  const api = window.marketpro;
  const [number, setNumber] = useState("");
  const [asking, setAsking] = useState(true);
  const { busy, error, run } = useDeviceAction(locale);
  const field = useRef<HTMLInputElement>(null);

  const ask = async () => {
    setAsking(true);
    const checked = await api.recheckPendingFiscal().catch(() => null);
    if (checked && !checked.left.some((row) => row.id === job.id)) return onDone(checked.left, checked.printed.includes(job.id));
    setAsking(false);
    window.setTimeout(() => field.current?.focus(), 0);
  };

  useEffect(() => {
    void ask();
  }, [job.id]);

  const answer = (rseq: number | null) => void run(async () => onDone(await api.resolvePendingFiscal(job.id, rseq), rseq !== null));
  const typed = Number(number);

  return (
    <div className="modal" role="alertdialog" aria-labelledby="pending-title" data-focus-lock="true">
      <div className="card pending-card">
        <h2 id="pending-title">{dt(locale, "pending.title")}</h2>
        <strong className="pending-sum">{formatAmdAmount(job.totalAmd)} ֏</strong>
        <p>{dt(locale, "pending.text")}</p>
        {asking ? (
          <p className="muted row"><i className="spinner small" /> {dt(locale, "pending.asking")}</p>
        ) : (
          <>
            <label>
              {dt(locale, "pending.number")}
              <input ref={field} inputMode="numeric" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, "").slice(0, 9))} />
            </label>
            {error && <div className="error">{error}</div>}
            <div className="row">
              <button className="primary" disabled={busy || !(typed > 0)} onClick={() => answer(typed)}>{dt(locale, "pending.yes")}</button>
              <button disabled={busy} onClick={() => answer(null)}>{dt(locale, "pending.no")}</button>
            </div>
            <div className="row">
              <button className="link" disabled={busy} onClick={() => void ask()}>{dt(locale, "pending.askAgain")}</button>
              <button className="link" disabled={busy} onClick={onLater}>{dt(locale, "pending.later")}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
