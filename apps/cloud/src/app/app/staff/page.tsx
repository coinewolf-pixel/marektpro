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
  const [form, setForm] = useState({ name: "", phone: "", email: "", password: "", role: "cashier" as Role });
  const [error, setError] = useState("");

  async function load() {
    const res = await fetch("/api/staff");
    if (!res.ok) {
      setError(t("error.forbidden"));
      return;
    }
    const data = (await res.json()) as { staff: Staff[] };
    setStaff(data.staff);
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
              <option value="manager">{t("staff.manager")}</option>
            </select>
          </label>
          <label className="field">
            {t("auth.phone")}
            <input value={form.phone} onChange={(e: any) => setForm({ ...form, phone: (e.target as HTMLInputElement).value })} />
          </label>
          <label className="field">
            {t("auth.email")}
            <input value={form.email} onChange={(e: any) => setForm({ ...form, email: (e.target as HTMLInputElement).value })} />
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
          </tr>
        </thead>
        <tbody>
          {staff.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>{s.role === "owner" ? t("staff.owner") : s.role === "manager" ? t("staff.manager") : t("staff.cashier")}</td>
              <td>{s.phone || s.email}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
