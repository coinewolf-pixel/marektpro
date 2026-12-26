"use client";

import { useEffect, useState, type FormEvent } from "react";
import { hasPermission, RETAIL_INDUSTRIES, type Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";
import { DownloadWindowsButton } from "@/components/DownloadWindowsButton";

interface BranchRow {
  id: string;
  publicId: string;
  name: string;
  address: string;
  phone: string | null;
  hdmHost: string | null;
  hdmPort: number | null;
}

interface TerminalRow {
  id: string;
  publicId: string;
  branchId: string;
  name: string;
  bindToken: string;
  deviceId: string | null;
  hdmHost: string | null;
  hdmPort: number | null;
  hdmCrn: string | null;
  useExtPOS: boolean;
  scannerEnabled: boolean;
  scalesEnabled: boolean;
}

export default function SettingsPage() {
  const { t, locale } = useLocale();
  const [role, setRole] = useState<Role>("cashier");
  const [storeName, setStoreName] = useState("");
  const [storePublicId, setStorePublicId] = useState("");
  const [token, setToken] = useState("");
  const [hdmHost, setHdmHost] = useState("");
  const [hdmPort, setHdmPort] = useState(1025);
  const [hdmCrn, setHdmCrn] = useState("");
  const [useExtPOS, setUseExtPOS] = useState(false);
  const [scannerEnabled, setScannerEnabled] = useState(true);
  const [scalesEnabled, setScalesEnabled] = useState(true);
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [terminals, setTerminals] = useState<TerminalRow[]>([]);
  const [branchName, setBranchName] = useState("");
  const [branchAddress, setBranchAddress] = useState("");
  const [branchPhone, setBranchPhone] = useState("");
  const [branchHdm, setBranchHdm] = useState("");
  const admin = hasPermission(role, "shift_admin");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [industries, setIndustries] = useState<string[]>(["grocery"]);
  const [allIndustries, setAllIndustries] = useState(false);

  async function load() {
    const me = (await fetch("/api/auth/me").then((r) => r.json())) as { user: { role: Role } };
    setRole(me.user.role);
    const data = (await fetch("/api/settings").then((r) => r.json())) as {
      store: { name: string; publicId: string; syncToken: string; industries?: string[]; allIndustries?: boolean };
      terminal: TerminalRow;
      branches: BranchRow[];
      terminals: TerminalRow[];
    };
    setStoreName(data.store?.name ?? "");
    setStorePublicId(data.store?.publicId ?? "");
    setToken(data.store?.syncToken ?? "");
    setIndustries(data.store?.industries?.length ? data.store.industries : ["grocery"]);
    setAllIndustries(Boolean(data.store?.allIndustries));
    setHdmHost(data.terminal?.hdmHost ?? "");
    setHdmPort(data.terminal?.hdmPort ?? 1025);
    setHdmCrn(data.terminal?.hdmCrn ?? "");
    setUseExtPOS(Boolean(data.terminal?.useExtPOS));
    setScannerEnabled(data.terminal?.scannerEnabled ?? true);
    setScalesEnabled(data.terminal?.scalesEnabled ?? true);
    setBranches(data.branches ?? []);
    setTerminals(data.terminals ?? []);
  }

  useEffect(() => {
    void load();
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: storeName, hdmHost, hdmPort, hdmCrn, useExtPOS, scannerEnabled, scalesEnabled, industries, allIndustries }),
    });
    setSaved(true);
    await load();
  }

  async function onCreateBranch(event: FormEvent) {
    event.preventDefault();
    setError("");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "createBranch",
        name: branchName,
        address: branchAddress,
        phone: branchPhone,
        hdmHost: branchHdm,
      }),
    });
    if (!res.ok) {
      const body = (await res.json()) as { messageHy?: string; messageRu?: string };
      setError((locale === "hy" ? body.messageHy : body.messageRu) || t("common.error"));
      return;
    }
    setBranchName("");
    setBranchAddress("");
    setBranchPhone("");
    setBranchHdm("");
    await load();
  }

  async function unlink(terminalId: string) {
    await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "unlinkTerminal", terminalId }),
    });
    await load();
  }

  if (!admin) return <p className="error">{t("error.forbidden")}</p>;

  return (
    <div>
      <form className="card" onSubmit={(e: FormEvent) => void onSave(e)}>
        <h1 style={{ fontSize: 32 }}>{t("app.settings")}</h1>
        <p>
          {t("ids.store")}: <span className="id-chip">{storePublicId}</span>
        </p>
        <label className="field">
          {t("settings.store")}
          <input value={storeName} onChange={(e: { target: HTMLInputElement }) => setStoreName(e.target.value)} />
        </label>
        <h3>{t("settings.industries")}</h3>
        <label className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={allIndustries} onChange={(e: { target: HTMLInputElement }) => setAllIndustries(e.target.checked)} />
          {t("settings.allIndustries")}
        </label>
        <p className="muted">{t("settings.allIndustriesHelp")}</p>
        {RETAIL_INDUSTRIES.map((row) => (
          <label key={row.id} className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <input
              type="checkbox"
              disabled={allIndustries}
              checked={allIndustries || industries.includes(row.id)}
              onChange={(e: { target: HTMLInputElement }) => {
                setIndustries((prev) => (e.target.checked ? [...new Set([...prev, row.id])] : prev.filter((id) => id !== row.id)));
              }}
            />
            {locale === "hy" ? row.nameHy : row.nameRu}
          </label>
        ))}
        <h3>{t("settings.hdm")}</h3>
        <label className="field">
          {t("settings.host")}
          <input value={hdmHost} onChange={(e: { target: HTMLInputElement }) => setHdmHost(e.target.value)} />
        </label>
        <label className="field">
          {t("settings.port")}
          <input type="number" value={hdmPort} onChange={(e: { target: HTMLInputElement }) => setHdmPort(Number(e.target.value))} />
        </label>
        <label className="field">
          {t("settings.crn")}
          <input value={hdmCrn} onChange={(e: { target: HTMLInputElement }) => setHdmCrn(e.target.value)} />
        </label>
        <fieldset className="field">
          <legend>{t("settings.useExtPOS")}</legend>
          <label className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <input type="radio" name="useExtPOS" checked={!useExtPOS} onChange={() => setUseExtPOS(false)} />
            {t("settings.useExtPosBuiltin")}
          </label>
          <label className="field" style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <input type="radio" name="useExtPOS" checked={useExtPOS} onChange={() => setUseExtPOS(true)} />
            {t("settings.useExtPosExternal")}
          </label>
        </fieldset>
        <p className="muted">{t("settings.useExtPOSHelp")}</p>
        <h3>{t("settings.hardware")}</h3>
        <label className="field" style={{ flexDirection: "row", gap: 8 }}>
          <input type="checkbox" checked={scannerEnabled} onChange={(e: { target: HTMLInputElement }) => setScannerEnabled(e.target.checked)} />
          {t("hw.scanner")}
        </label>
        <label className="field" style={{ flexDirection: "row", gap: 8 }}>
          <input type="checkbox" checked={scalesEnabled} onChange={(e: { target: HTMLInputElement }) => setScalesEnabled(e.target.checked)} />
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

      <div className="card" style={{ marginTop: 16 }}>
        <h2>{t("settings.branches")}</h2>
        <table className="table">
          <thead>
            <tr>
              <th>{t("ids.branch")}</th>
              <th>{t("branch.name")}</th>
              <th>{t("branch.address")}</th>
              <th>{t("settings.host")}</th>
            </tr>
          </thead>
          <tbody>
            {branches.map((branch) => (
              <tr key={branch.id}>
                <td>
                  <span className="id-chip">{branch.publicId}</span>
                </td>
                <td>{branch.name}</td>
                <td>{branch.address}</td>
                <td>{branch.hdmHost ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {role === "owner" ? (
          <form onSubmit={(e: FormEvent) => void onCreateBranch(e)} style={{ marginTop: 16 }}>
            <h3>{t("branch.add")}</h3>
            <label className="field">
              {t("branch.name")}
              <input value={branchName} onChange={(e: { target: HTMLInputElement }) => setBranchName(e.target.value)} required />
            </label>
            <label className="field">
              {t("branch.address")}
              <input value={branchAddress} onChange={(e: { target: HTMLInputElement }) => setBranchAddress(e.target.value)} required />
            </label>
            <label className="field">
              {t("branch.phone")}
              <input value={branchPhone} onChange={(e: { target: HTMLInputElement }) => setBranchPhone(e.target.value)} />
            </label>
            <label className="field">
              {t("settings.host")}
              <input value={branchHdm} onChange={(e: { target: HTMLInputElement }) => setBranchHdm(e.target.value)} />
            </label>
            {error ? <p className="error">{error}</p> : null}
            <button className="btn btn-navy" type="submit">
              {t("branch.add")}
            </button>
          </form>
        ) : null}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>{t("settings.terminals")}</h2>
        <p className="muted">{t("download.pasteHint")}</p>
        <p>
          {t("ids.store")}: <span className="id-chip">{storePublicId}</span>
        </p>
        {branches.map((branch) => (
          <p key={branch.id}>
            {t("ids.branch")}: <span className="id-chip">{branch.publicId}</span>
            {branch.name ? ` · ${branch.name}` : ""}
          </p>
        ))}
        <p style={{ margin: "12px 0 16px" }}>
          <DownloadWindowsButton />
        </p>
        <table className="table">
          <thead>
            <tr>
              <th>{t("ids.terminal")}</th>
              <th>{t("ids.branch")}</th>
              <th>{t("ids.device")}</th>
              <th>{t("license.seats")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {terminals.map((terminal) => (
              <tr key={terminal.id}>
                <td>
                  <span className="id-chip">{terminal.publicId}</span>
                </td>
                <td>{branches.find((b) => b.id === terminal.branchId)?.publicId ?? terminal.branchId}</td>
                <td>{terminal.deviceId ?? "—"}</td>
                <td>{terminal.deviceId ? t("license.bound") : t("license.unbound")}</td>
                <td>
                  {role === "owner" && terminal.deviceId ? (
                    <button className="btn btn-ghost" type="button" onClick={() => void unlink(terminal.id)}>
                      {t("license.unlink")}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
