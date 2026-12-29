import { useState } from "react";
import type { Locale, TillAccess } from "@marketpro/shared";
import type { SyncStatus } from "../shared/types";
import { onPhone } from "./Camera";
import { HelpButton } from "./HelpPanel";
import { dt, type DesktopI18nKey } from "./i18n";
import { useDeviceAction } from "./useDeviceAction";

const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("ru-RU", { timeZone: "Asia/Yerevan" }) : "");

function say(locale: Locale, key: DesktopI18nKey, access: TillAccess): string {
  return dt(locale, key).replace("{date}", day(access.until)).replace("{no}", access.billNo ?? "").replace(/\s{2,}/g, " ").replace(/\s+([.,։])/g, "$1");
}

/** Полоска над кассой: срок заканчивается, закончился или смена последняя. */
export function AccessBanner({ locale, access }: { locale: Locale; access: TillAccess | null }) {
  if (!access) return null;
  return (
    <div className="update-banner warn">
      {say(locale, access.state === "closed" ? "access.lastShift" : access.state === "soon" ? "access.soon" : "access.grace", access)}
      {access.state !== "closed" && access.closesAt ? ` ${dt(locale, "access.closes").replace("{date}", day(access.closesAt))}` : ""}
    </div>
  );
}

/** Вместо кассы, когда продавать нельзя: что оплатить и как открыть кассу снова. */
export function AccessClosed({ locale, access, onStatus }: { locale: Locale; access: TillAccess; onStatus: (next: SyncStatus) => void }) {
  const { busy, error, run } = useDeviceAction(locale);
  const [still, setStill] = useState(false);
  const check = async () => {
    setStill(false);
    const next = await window.marketpro.syncNow();
    onStatus(next);
    setStill(next.access?.state === "closed");
  };
  return (
    <div className="view">
      <section className="block access-closed">
        <h2>{dt(locale, "access.title")}</h2>
        <p>{say(locale, "access.text", access)}</p>
        {access.billNo ? <strong>{access.billNo}</strong> : null}
        <div className="row">
          <button className="primary" disabled={busy} onClick={() => void run(check)}>{dt(locale, busy ? "access.checking" : "access.check")}</button>
          {/* в приложении из Google Play ссылки на оплату запрещены: там только номер счёта */}
          {onPhone() ? null : <button onClick={() => void run(async () => window.marketpro.openCloudPage("billing", (await window.marketpro.getSettings()).cloudUrl))}>{dt(locale, "access.openBill")}</button>}
          <HelpButton locale={locale} />
        </div>
        {still ? <p className="hint" role="status">{dt(locale, "access.still")}</p> : null}
        {error ? <div className="error">{error}</div> : null}
        <p className="hint">{dt(locale, "access.kept")}</p>
      </section>
    </div>
  );
}
