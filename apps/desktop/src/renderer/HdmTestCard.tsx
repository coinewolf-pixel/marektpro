import { useState } from "react";
import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

/** Проверочный чек на 10 ֏: печатается по-настоящему, поэтому кнопка есть только у владельца. */
export function HdmTestCard({ locale }: { locale: Locale }) {
  const api = window.marketpro;
  const [receipt, setReceipt] = useState<{ rseq: number; crn: string; cashAsPartial: boolean } | null>(null);
  const [returned, setReturned] = useState<number | null>(null);
  const { busy, error, run } = useDeviceAction(locale);
  const say = (key: "test.cash" | "test.partial" | "test.returned", rseq: number) => dt(locale, key).replace("{n}", String(rseq));
  return (
    <div className="hdm-test">
      <h4>{dt(locale, "test.title")}</h4>
      <p className="hint">{dt(locale, "test.hint")}</p>
      <div className="row">
        <button
          type="button"
          disabled={busy || (receipt !== null && returned === null)}
          onClick={() => {
            setReceipt(null);
            setReturned(null);
            void run(async () => setReceipt(await api.printTestReceipt()));
          }}
        >
          {busy ? dt(locale, "pay.printing") : dt(locale, "test.print")}
        </button>
        {receipt && returned === null ? (
          <button type="button" className="accent" disabled={busy} onClick={() => void run(async () => setReturned(await api.returnTestReceipt(receipt)))}>
            {dt(locale, "test.return")}
          </button>
        ) : null}
      </div>
      {receipt ? <p className={receipt.cashAsPartial ? "error" : "ok"}>{say(receipt.cashAsPartial ? "test.partial" : "test.cash", receipt.rseq)}</p> : null}
      {returned !== null ? <p className="ok">{say("test.returned", returned)}</p> : null}
      {error && <div className="error">{error}</div>}
    </div>
  );
}
