import { useEffect, useState } from "react";
import type { UpdateState } from "../shared/update-feed";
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

export function UpdateSettingsCard({ locale }: { locale: Locale }) {
  const api = window.marketpro;
  const [state, setState] = useState<UpdateState>({ status: "idle", version: null, percent: 0, current: "", error: null, checked: false });

  useEffect(() => {
    void api.getUpdateState().then(setState).catch(() => undefined);
    return api.onUpdateState(setState);
  }, [api]);

  let line = dt(locale, "update.idle");
  if (state.status === "checking") line = dt(locale, "update.checking");
  else if (state.status === "downloading") line = `${dt(locale, "update.downloading")} ${state.version ?? ""} · ${state.percent}%`;
  else if (state.status === "ready") line = `${dt(locale, "update.ready")} ${state.version}`;
  else if (state.error) line = `${dt(locale, "update.failed")}: ${state.error}`;
  else if (state.checked) line = dt(locale, "update.upToDate");

  return (
    <section className="pc-ip-card update-card">
      <h2>{dt(locale, "update.title")}</h2>
      <div className="update-row">
        <div>
          <strong>{state.current || "-"}</strong>
          <div className={state.error ? "error" : "muted"}>{line}</div>
          {state.status === "ready" && <div className="hint">{dt(locale, "update.safe")}</div>}
        </div>
        {state.status === "ready" ? (
          <button type="button" className="primary" onClick={() => void api.installUpdate()}>{dt(locale, "update.install")}</button>
        ) : (
          <button type="button" disabled={state.status === "checking" || state.status === "downloading"} onClick={() => void api.checkUpdate().then(setState)}>
            {dt(locale, "update.check")}
          </button>
        )}
      </div>
    </section>
  );
}

export function HdmSpyCard({ locale }: { locale: Locale }) {
  const api = window.marketpro;
  const [state, setState] = useState<{ running: boolean; entries: Array<{ at: string; dir: string; op: number; code?: number; json: string }> }>({ running: false, entries: [] });
  const [err, setErr] = useState("");
  const [diag, setDiag] = useState("");
  const [diagBusy, setDiagBusy] = useState(false);

  const refresh = () => void api.spyState().then(setState).catch(() => undefined);
  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, 3000);
    return () => window.clearInterval(id);
  }, []);

  const lines = state.entries
    .filter((e) => ![1, 2, 3, 12].includes(e.op))
    .map((e) => (e.dir === "request" ? `→ op ${e.op}  ${e.json}` : `← op ${e.op}  code ${e.code}  ${e.json}`));

  return (
    <section className="pc-ip-card">
      <h2>{dt(locale, "spy.title")}</h2>
      <p className="hint">{dt(locale, "spy.hint")}</p>
      <div className="update-row">
        {state.running ? (
          <button type="button" onClick={() => void api.spyStop().then(refresh)}>{dt(locale, "spy.stop")}</button>
        ) : (
          <button type="button" onClick={() => void api.spyStart().then(refresh).catch((e: Error) => setErr(e.message))}>{dt(locale, "spy.start")}</button>
        )}
        <span className={state.running ? "ok" : "muted"}>{state.running ? dt(locale, "spy.on") : dt(locale, "spy.off")}</span>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="update-row">
        <button type="button" disabled={diagBusy} onClick={() => { setDiagBusy(true); setDiag(""); void api.diagSimpleCash().then(setDiag).finally(() => setDiagBusy(false)); }}>
          {dt(locale, "spy.diagCash")}
        </button>
        <span className={diag === "OK" ? "ok" : "error"}>{diag === "OK" ? dt(locale, "spy.diagOk") : diag}</span>
      </div>
      <div className="update-row">
        <button type="button" disabled={diagBusy} onClick={() => { setDiagBusy(true); setDiag(""); void api.diagCashMatrix().then(setDiag).finally(() => setDiagBusy(false)); }}>
          {dt(locale, "spy.diagMatrix")}
        </button>
      </div>
      {state.running && (
        <pre className="spy-log">{lines.length ? lines.join("\n") : dt(locale, "spy.empty")}</pre>
      )}
    </section>
  );
}
