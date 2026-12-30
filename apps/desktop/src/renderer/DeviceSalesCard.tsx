import { useEffect, useState } from "react";
import { formatAmdAmount, type Locale } from "@marketpro/shared";
import type { DeviceSaleRow, DeviceSalesPage, DeviceSalesResult, DeviceSalesStatus } from "../shared/types";
import { dt, type DesktopI18nKey } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

const WHY: Partial<Record<DeviceSaleRow["state"], DesktopI18nKey>> = {
  simple: "ds.simple",
  prepayment: "ds.prepayment",
  returnUnknown: "ds.returnUnknown",
  noCode: "ds.noCode",
  unreadable: "ds.unreadable",
};

/** Продажи, пробитые прямо на аппарате: читаем из его памяти, показываем и только потом записываем. */
export function DeviceSalesCard({ locale, auto, onAuto }: { locale: Locale; auto: boolean; onAuto: (on: boolean) => void }) {
  const api = window.marketpro;
  const [from, setFrom] = useState("");
  const [page, setPage] = useState<DeviceSalesPage | null>(null);
  const [result, setResult] = useState<DeviceSalesResult | null>(null);
  const { busy, error, run } = useDeviceAction(locale);
  const [status, setStatus] = useState<DeviceSalesStatus | null>(null);
  useEffect(() => {
    const ask = () => void api.deviceSalesStatus().then(setStatus).catch(() => setStatus(null));
    ask();
    const timer = window.setInterval(ask, 3000);
    return () => window.clearInterval(timer);
  }, [api, auto]);
  const nextStart = () => api.deviceSalesStart().then((n) => setFrom(String(n))).catch(() => undefined);
  useEffect(() => void nextStart(), []);
  const ready = page?.rows.filter((row) => row.state === "ready").length ?? 0;
  const say = (key: DesktopI18nKey, mark: string, value: string | number) => dt(locale, key).replace(mark, String(value));

  return (
    <section className="block">
      <h3>{dt(locale, "ds.title")}</h3>
      <p className="hint">{dt(locale, "ds.hint")}</p>
      <label className="check"><input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} /> {dt(locale, "ds.auto")}</label>
      {status ? (
        <p className={status.state === "ok" ? "ok ds-status" : "ds-status"} role="status">
          <i className={`dot ${status.state === "ok" ? "ok" : status.state === "noAnswer" ? "" : "wait"}`} />
          {dt(locale, `ds.st.${status.state}`).replace("{time}", new Date(status.checkedAt).toLocaleTimeString("ru-RU"))}
        </p>
      ) : null}
      {auto && status?.state !== "ok" ? <p className="hint">{dt(locale, "ds.autoHint")}</p> : null}
      {status?.old ? <p className="low-note">{dt(locale, "ds.st.old").replace("{list}", status.old.from === status.old.to ? String(status.old.from) : `${status.old.from}–${status.old.to}`)}</p> : null}
      <div className="row">
        <label className="ds-from">
          {dt(locale, "ds.from")}
          <input inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, "").slice(0, 9))} />
        </label>
        <button
          type="button"
          disabled={busy || !from}
          onClick={() => {
            setPage(null);
            setResult(null);
            void run(async () => {
              const read = await api.readDeviceSales(Number(from));
              setPage(read);
              if (read.rows.length === 0) await nextStart();
            });
          }}
        >
          {dt(locale, busy && !page ? "ds.reading" : "ds.read")}
        </button>
      </div>
      {page && page.rows.length === 0 ? <p className="ok">{dt(locale, "ds.none")}</p> : null}
      {page && page.rows.length > 0 ? (
        <>
          <ul className="ds-list">
            {page.rows.map((row) => (
              <li key={row.rseq} className={row.state === "ready" ? "" : "ds-off"}>
                <div className="ds-head">
                  <b>№ {row.rseq}</b>
                  <span>{row.createdAt ? new Date(row.createdAt).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : ""}</span>
                  {row.kind === "return" && row.state === "ready" ? <span className="tag">{dt(locale, "ds.return")}</span> : null}
                  {row.totalAmd > 0 ? <b className="ds-sum">{formatAmdAmount(row.totalAmd)} ֏</b> : null}
                </div>
                {row.lines.map((line, i) => (
                  <div key={i} className="ds-line">
                    <span>{line.name || "?"}</span>
                    {line.known || row.kind === "return" ? null : <span className="tag">{dt(locale, "ds.new")}</span>}
                    <span className="ds-sum">{line.qty} {line.unit}</span>
                  </div>
                ))}
                {WHY[row.state] ? <p className="low-note">{dt(locale, WHY[row.state]!)}</p> : null}
              </li>
            ))}
          </ul>
          {page.more ? <p className="hint">{dt(locale, "ds.more")}</p> : null}
          <button
            type="button"
            className="accent"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setResult(await api.addDeviceSales());
                setPage(null);
                await nextStart();
              })
            }
          >
            {ready > 0 ? say("ds.add", "{n}", ready) : dt(locale, "ds.skip")}
          </button>
        </>
      ) : null}
      {result ? (
        <p className="ok">
          {say("ds.added", "{n}", result.added)} {result.products > 0 ? say("ds.newGoods", "{n}", result.products) : ""}
        </p>
      ) : null}
      {result && result.left.length > 0 ? <p className="low-note">{say("ds.left", "{list}", result.left.join(", "))}</p> : null}
      {error && <div className="error">{error}</div>}
    </section>
  );
}
