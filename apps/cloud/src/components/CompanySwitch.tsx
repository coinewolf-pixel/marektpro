"use client";

import { useEffect, useState } from "react";
import type { Company } from "@/lib/accountants";
import { enterCompany, loadCompanies } from "./companies";

/** Какой магазин открыт у бухгалтера. Другой выбирают здесь же, раздел остаётся тот же. */
export function CompanySwitch({ storeId }: { storeId: string }) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadCompanies().then((list) => setCompanies(list?.companies ?? []), () => undefined);
  }, []);
  const label = (company: Company) => (company.tin ? `${company.name}, ${company.tin}` : company.name);
  const now = companies.find((company) => company.storeId === storeId);
  if (!now) return null;
  if (companies.length === 1) return <>{label(now)}</>;
  return (
    <select
      className="company-switch"
      aria-label={label(now)}
      disabled={busy}
      value={storeId}
      onChange={(e: any) => {
        setBusy(true);
        void enterCompany(e.target.value, window.location.pathname).then((opened) => setBusy(opened));
      }}
    >
      {companies.map((company) => (
        <option key={company.storeId} value={company.storeId} disabled={company.suspended}>
          {label(company)}
        </option>
      ))}
    </select>
  );
}
