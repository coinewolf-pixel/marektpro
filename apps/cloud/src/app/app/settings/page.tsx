"use client";

import { FormEvent, useEffect, useState } from "react";
import { hasPermission, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";

export default function SettingsPage() {
  const { t } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [storeName, setStoreName] = useState("");
  const [token, setToken] = useState("");
  const [hdmHost, setHdmHost] = useState("");
  const [hdmPort, setHdmPort] = useState(1025);
  const [hdmCrn, setHdmCrn] = useState("");
  const [useExtPOS, setUseExtPOS] = useState(false);
  const [scannerEnabled, setScannerEnabled] = useState(true);
  const [scalesEnabled, setScalesEnabled] = useState(true);
  const admin = hasPermission(role, "shift_admin");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/me")
      .then((r) => r.json())
      .then((me: { user: { role: Role } }) => setRole(me.user.role));
    void fetch("/api/settings")
      .then((r) => r.json())
      .then((data: { store: { name: string; syncToken: string }; terminal: { hdmHost: string; hdmPort: number; hdmCrn: string; useExtPOS: boolean; scannerEnabled: boolean; scalesEnabled: boolean } }) => {
        setStoreName(data.store?.name ?? "");
        setToken(data.store?.syncToken ?? "");
        setHdmHost(data.terminal?.hdmHost ?? "");
        setHdmPort(data.terminal?.hdmPort ?? 1025);
        setHdmCrn(data.terminal?.hdmCrn ?? "");
        setUseExtPOS(Boolean(data.terminal?.useExtPOS));
        setScannerEnabled(data.terminal?.scannerEnabled ?? true);
        setScalesEnabled(data.terminal?.scalesEnabled ?? true);
      });
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: storeName, hdmHost, hdmPort, hdmCrn, useExtPOS, scannerEnabled, scalesEnabled }),
    });
    setSaved(true);
  }

  if (!admin) return <p className="error">{t("error.forbidden")}</p>;

  return (
    <form className="card" onSubmit={(e: any) => void onSave(e)}>
      <h1 style={{ fontSize: 32 }}>{t("app.settings")}</h1>
      <label className="field">
        {t("settings.store")}
        <input value={storeName} onChange={(e: any) => setStoreName((e.target as HTMLInputElement).value)} />
      </label>
      <h3>{t("settings.hdm")}</h3>
      <label className="field">
        {t("settings.host")}
        <input value={hdmHost} onChange={(e: any) => setHdmHost((e.target as HTMLInputElement).value)} />
      </label>
      <label className="field">
        {t("settings.port")}
        <input type="number" value={hdmPort} onChange={(e: any) => setHdmPort(Number((e.target as HTMLInputElement).value))} />
      </label>
      <label className="field">
        {t("settings.crn")}
        <input value={hdmCrn} onChange={(e: any) => setHdmCrn((e.target as HTMLInputElement).value)} />
      </label>
      <label className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={useExtPOS} onChange={(e: any) => setUseExtPOS((e.target as HTMLInputElement).checked)} />
        {t("settings.useExtPOS")}
      </label>
      <p className="muted">{t("settings.useExtPOSHelp")}</p>
      <h3>{t("settings.hardware")}</h3>
      <label className="field" style={{ flexDirection: "row", gap: 8 }}>
        <input type="checkbox" checked={scannerEnabled} onChange={(e: any) => setScannerEnabled((e.target as HTMLInputElement).checked)} />
        {t("hw.scanner")}
      </label>
      <label className="field" style={{ flexDirection: "row", gap: 8 }}>
        <input type="checkbox" checked={scalesEnabled} onChange={(e: any) => setScalesEnabled((e.target as HTMLInputElement).checked)} />
        {t("hw.scales")}
      </label>
      <label className="field">
        {t("settings.syncToken")}
        <input readOnly value={token} />
      </label>
      <button className="btn btn-primary" type="submit">
        {t("settings.save")}
      </button>
      {saved ? <p>{t("settings.saved")}</p> : null}
    </form>
  );
}
