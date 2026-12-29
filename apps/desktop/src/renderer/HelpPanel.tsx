import { useEffect, useState } from "react";
import type { Locale } from "@marketpro/shared";
import type { HelpInfo } from "../shared/types";
import { onPhone } from "./Camera";
import { dt } from "./i18n";
import { Icon } from "./Icon";
import { useDeviceAction } from "./useDeviceAction";

/** Удалённая помощь есть только на компьютере: на телефоне она показала бы поддержке весь личный экран. */
function Remote({ locale, info, run }: { locale: Locale; info: HelpInfo; run: ReturnType<typeof useDeviceAction>["run"] }) {
  return (
    <>
      <h3>{dt(locale, "help.remote")}</h3>
      <p className="muted">{dt(locale, info.tools.length > 0 ? "help.remoteHint" : "help.remoteInstall")}</p>
      {info.tools.map((tool) => (
        <div key={tool.id} className="help-tool">
          <b className="grow">{tool.name}</b>
          {tool.number && <strong>{tool.number}</strong>}
          <button className="accent" onClick={() => void run(() => window.marketpro.openRemoteTool(tool.id))}>{dt(locale, "help.open")}</button>
        </div>
      ))}
      <div className="row">
        {!info.tools.some((tool) => tool.id === "anydesk") && (
          <button className={info.tools.length === 0 ? "accent" : ""} onClick={() => void run(() => window.marketpro.openHelpLink("anydesk"))}>{dt(locale, "help.getAnydesk")}</button>
        )}
        {info.windows && <button onClick={() => void run(() => window.marketpro.openHelpLink("quickAssist"))}>{dt(locale, "help.quickAssist")}</button>}
      </div>
    </>
  );
}

/** Помощь: кому позвонить и как пустить поддержку к этому компьютеру. Работает и до входа, и без интернета. */
export function HelpPanel({ locale, onClose }: { locale: Locale; onClose: () => void }) {
  const [info, setInfo] = useState<HelpInfo | null>(null);
  const { error, run } = useDeviceAction(locale);
  useEffect(() => {
    void window.marketpro.getHelp().then(setInfo);
  }, []);
  const page = (name: "privacy" | "deleteAccount") => void run(async () => window.marketpro.openCloudPage(name, (await window.marketpro.getSettings()).cloudUrl));
  const contacts = info ? ([
    ["help.phone", info.contacts.phone],
    ["help.whatsapp", info.contacts.whatsapp],
    ["help.telegram", info.contacts.telegram],
    ["help.email", info.contacts.email],
  ] as const).filter(([, value]) => value) : [];
  return (
    <div className="modal" data-focus-lock="true" onClick={onClose}>
      <div className="card help" onClick={(e) => e.stopPropagation()}>
        <div className="page-head">
          <h2>{dt(locale, "help.title")}</h2>
          <button data-back className="icon-btn" aria-label={dt(locale, "pay.close")} onClick={onClose}><Icon name="close" size={18} /></button>
        </div>
        {!info ? <p className="muted">{dt(locale, "help.loading")}</p> : (
          <>
            {contacts.length > 0 && (
              <dl>
                {contacts.map(([key, value]) => <div key={key}><dt>{dt(locale, key)}</dt><dd>{value}</dd></div>)}
              </dl>
            )}
            {onPhone() ? null : <Remote locale={locale} info={info} run={run} />}
            {error && <div className="error">{error}</div>}
            <p className="low-note">{dt(locale, "help.warning")}</p>
            <div className="row">
              <button className="ghost" onClick={() => page("privacy")}>{dt(locale, "help.privacy")}</button>
              <button className="ghost" onClick={() => page("deleteAccount")}>{dt(locale, "help.deleteAccount")}</button>
            </div>
            <p className="muted small">{dt(locale, "help.version")} {info.version}{info.store ? ` · ${info.store}` : ""}{info.ip ? ` · ${info.ip}` : ""}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** Кнопка помощи в шапке кассы и на экранах входа. После закрытия фокус возвращается туда, где человек печатал. */
export function HelpButton({ locale, onClosed }: { locale: Locale; onClosed?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="icon-btn" title={dt(locale, "help.title")} aria-label={dt(locale, "help.title")} onClick={() => setOpen(true)}>
        <Icon name="support" />
      </button>
      {open && <HelpPanel locale={locale} onClose={() => { setOpen(false); onClosed?.(); }} />}
    </>
  );
}
