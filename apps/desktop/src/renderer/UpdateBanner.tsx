import { useEffect, useState } from "react";
import { NOT_CONNECTED, type UpdateState } from "../shared/update-feed";
import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";

export function UpdateBanner({ locale }: { locale: Locale }) {
  const api = window.marketpro;
  const [state, setState] = useState<UpdateState>({ status: "idle", version: null, percent: 0, current: "", error: null, checked: false });
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);

  useEffect(() => {
    void api.getUpdateState().then(setState).catch(() => undefined);
    return api.onUpdateState(setState);
  }, [api]);

  if (state.status !== "ready" || state.version === dismissedVersion) return null;
  return (
    <div className="update-banner" role="status">
      <span>
        {dt(locale, "update.ready")} <b>{state.version}</b>. {dt(locale, "update.safe")}
      </span>
      <span className="update-actions">
        <button type="button" onClick={() => void api.installUpdate()}>
          {dt(locale, "update.install")}
        </button>
        <button type="button" className="ghost" onClick={() => setDismissedVersion(state.version)}>
          {dt(locale, "update.later")}
        </button>
      </span>
    </div>
  );
}

/** Версия всегда на виду, под разделами: нажали, и программа проверила обновление или поставила его. */
export function VersionLine({ locale }: { locale: Locale }) {
  const api = window.marketpro;
  const [state, setState] = useState<UpdateState>({ status: "idle", version: null, percent: 0, current: "", error: null, checked: false });

  useEffect(() => {
    void api.getUpdateState().then(setState).catch(() => undefined);
    return api.onUpdateState(setState);
  }, [api]);

  if (!state.current) return null;
  const ready = state.status === "ready";
  const working = state.status === "checking" || state.status === "downloading";
  let line = dt(locale, "update.check");
  if (state.store) line = dt(locale, "update.store");
  else if (ready) line = `${dt(locale, "update.install")}: ${state.version}`;
  else if (state.status === "checking") line = dt(locale, "update.checking");
  else if (state.status === "downloading") line = `${dt(locale, "update.downloading")} ${state.version ?? ""} · ${state.percent}%`;
  else if (state.error) line = dt(locale, state.error === NOT_CONNECTED ? "update.connect" : "update.failed");
  else if (state.checked) line = dt(locale, "update.upToDate");
  return (
    <button type="button" className={`version-line ${ready ? "ready" : ""}`} disabled={working || state.store} title={line} onClick={() => void (ready ? api.installUpdate() : api.checkUpdate().then(setState))}>
      <b>{dt(locale, "update.version").replace("{v}", state.current)}</b>
      <span>{line}</span>
    </button>
  );
}

export function UpdateSettingsCard({ locale }: { locale: Locale }) {
  const api = window.marketpro;
  const [state, setState] = useState<UpdateState>({ status: "idle", version: null, percent: 0, current: "", error: null, checked: false });

  useEffect(() => {
    void api.getUpdateState().then(setState).catch(() => undefined);
    return api.onUpdateState(setState);
  }, [api]);

  let line = dt(locale, "update.idle");
  if (state.store) line = dt(locale, "update.store");
  else if (state.status === "checking") line = dt(locale, "update.checking");
  else if (state.status === "downloading") line = `${dt(locale, "update.downloading")} ${state.version ?? ""} · ${state.percent}%`;
  else if (state.status === "ready") line = `${dt(locale, "update.ready")} ${state.version}`;
  else if (state.error) line = state.error === NOT_CONNECTED ? dt(locale, "update.connect") : `${dt(locale, "update.failed")}: ${state.error}`;
  else if (state.checked) line = dt(locale, "update.upToDate");

  return (
    <section className="block update-card">
      <h3>{dt(locale, "update.title")}</h3>
      <div className="update-row">
        <div>
          <strong>{state.current || "-"}</strong>
          <div className={state.error ? "error" : "muted"}>{line}</div>
          {state.status === "ready" && <div className="hint">{dt(locale, "update.safe")}</div>}
        </div>
        {state.store ? null : state.status === "ready" ? (
          <button type="button" className="accent" onClick={() => void api.installUpdate()}>{dt(locale, "update.install")}</button>
        ) : (
          <button type="button" disabled={state.status === "checking" || state.status === "downloading"} onClick={() => void api.checkUpdate().then(setState)}>
            {dt(locale, "update.check")}
          </button>
        )}
      </div>
    </section>
  );
}
