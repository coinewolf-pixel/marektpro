import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

/** Счета поставщиков из налоговой: логин и пароль вводят в кабинете, он открывается здесь же. */
export function TaxCard({ locale }: { locale: Locale }) {
  const { busy, error, run } = useDeviceAction(locale);
  return (
    <section className="block">
      <h3>e-Invoicing</h3>
      <p className="hint">{dt(locale, "tax.hint")}</p>
      <div className="row">
        <button type="button" disabled={busy} onClick={() => void run(() => window.marketpro.openCabinet("tax"))}>
          {dt(locale, busy ? "cabinet.opening" : "tax.open")}
        </button>
        {error ? <span className="error">{error}</span> : null}
      </div>
    </section>
  );
}
