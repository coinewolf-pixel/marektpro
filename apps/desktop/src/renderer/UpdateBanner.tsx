import { useEffect, useState } from "react";
import type { UpdateState } from "../shared/update-feed";
import type { Locale } from "@marketpro/shared";
import { dt } from "./i18n";

export function UpdateBanner({ locale }: { locale: Locale }) {
  const api = window.marketpro;
  const [state, setState] = useState<UpdateState>({ status: "idle", version: null, percent: 0 });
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
