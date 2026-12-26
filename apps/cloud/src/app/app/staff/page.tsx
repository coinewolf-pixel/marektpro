"use client";

import { FormEvent, useEffect, useState } from "react";
import type { Role } from "@marketpro/shared";
import { useLocale } from "@/components/LocaleProvider";

interface Staff {
  id: string;
  name: string;
  role: Role;
  phone: string | null;
  email: string | null;
}

export default function StaffPage() {
  const { t } = useLocale();
  const [staff, setStaff] = useState<Staff[]>([]);
  const [form, setForm] = useState({ name: "", phone: "", email: "", password: "", pin: "", role: "cashier" as Role, branchId: "", terminalId: "" });
  const [pinDraft, setPinDraft] = useState<Record<string, string>>({});
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [tills, setTills] = useState<Array<{ id: string; name: string; branchId: string }>>([]);
  const [error, setError] = useState("");

  async function load() {
    const res = await fetch("/api/staff");
    if (!res.ok) {
      setError(t("error.forbidden"));
      return;
    }
    const data = (await res.json()) as { staff: Staff[] };
    setStaff(data.staff);
    const chain = (await fetch("/api/branches").then((r) => r.json())) as {
      branches?: Array<{ id: string; name: string }>;
      terminals?: Array<{ id: string; name: string; branchId: string }>;
    };
    setBranches(chain.branches ?? []);
    setTills(chain.terminals ?? []);
  }

  useEffect(() => {
    void load();
  }, []);

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    await fetch("/api/staff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(form),
    });
    await load();
  }

  if (error) return <p className="error">{error}</p>;

  return (
    <div>
      <h1 style={{ fontSize: 32 }}>{t("app.staff")}</h1>
      <form className="card" onSubmit={(e: any) => void onAdd(e)}>
        <div className="grid-2">
          <label className="field">
            {t("staff.name")}
            <input value={form.name} onChange={(e: any) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} required />
          </label>
          <label className="field">
            {t("staff.role")}
            <select value={form.role} onChange={(e: any) => setForm({ ...form, role: (e.target as HTMLSelectElement).value as Role })}>
              <option value="cashier">{t("staff.cashier")}</option>
              <option value="warehouse">{t("staff.warehouse")}</option>
              <option value="manager">{t("staff.manager")}</option>
            </select>
          </label>
          <label className="field">
            {t("branch.label")}
            <select value={form.branchId} onChange={(e: any) => setForm({ ...form, branchId: (e.target as HTMLSelectElement).value })}>
              <option value="">{t("branch.all")}</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t("till.label")}
            <select value={form.terminalId} onChange={(e: any) => setForm({ ...form, terminalId: (e.target as HTMLSelectElement).value })}>
              <option value="">{t("till.all")}</option>
              {tills
                .filter((till) => !form.branchId || till.branchId === form.branchId)
                .map((till) => (
                  <option key={till.id} value={till.id}>
                    {till.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            {t("auth.phone")}
            <input value={form.phone} onChange={(e: any) => setForm({ ...form, phone: (e.target as HTMLInputElement).value })} />
          </label>
          <label className="field">
            {t("auth.email")}
            <input
              type="email"
              required
              value={form.email}
              onChange={(e: any) => setForm({ ...form, email: (e.target as HTMLInputElement).value })}
            />
          </label>
          <label className="field">
            {t("auth.password")}
            <input
              type="password"
              value={form.password}
              onChange={(e: any) => setForm({ ...form, password: (e.target as HTMLInputElement).value })}
              required
            />
          </label>
          <label className="field">
            {t("staff.pin")}
            <input
              inputMode="numeric"
              value={form.pin}
              onChange={(e: any) => setForm({ ...form, pin: (e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8) })}
              placeholder={t("staff.pinHint")}
            />
          </label>
        </div>
        <button className="btn btn-primary" type="submit">
          {t("staff.add")}
        </button>
      </form>
      <table className="table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>{t("auth.ownerName")}</th>
            <th>{t("staff.role")}</th>
            <th>{t("auth.phone")}</th>
            <th>{t("staff.pin")}</th>
          </tr>
        </thead>
        <tbody>
          {staff.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>
                {s.role === "owner"
                  ? t("staff.owner")
                  : s.role === "manager"
                    ? t("staff.manager")
                    : s.role === "warehouse"
                      ? t("staff.warehouse")
                      : t("staff.cashier")}
              </td>
              <td>{s.phone || s.email}</td>
              <td>
                <input
                  inputMode="numeric"
                  value={pinDraft[s.id] ?? ""}
                  onChange={(e: any) =>
                    setPinDraft({ ...pinDraft, [s.id]: (e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8) })
                  }
                  placeholder={t("staff.pinHint")}
                  style={{ width: 90, marginRight: 8 }}
                />
                <button
                  className="btn"
                  type="button"
                  onClick={() =>
                    void fetch("/api/staff", {
                      method: "PATCH",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ userId: s.id, pin: pinDraft[s.id] }),
                    }).then(() => setPinDraft({ ...pinDraft, [s.id]: "" }))
                  }
                >
                  {t("staff.savePin")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
