import type { Company } from "@/lib/accountants";

export interface CompanyList {
  accountant: { email: string; name: string; shortId: string };
  companies: Company[];
}

/** `null`: бухгалтер не вошёл. */
export async function loadCompanies(): Promise<CompanyList | null> {
  const res = await fetch("/api/accountant");
  if (res.status === 401) return null;
  if (!res.ok) throw new Error("accountant");
  return (await res.json()) as CompanyList;
}

/** Открывает магазин и загружает раздел заново: на экране не остаётся ни одной цифры прежнего магазина. */
export async function enterCompany(storeId: string, path = "/app/reports"): Promise<boolean> {
  const res = await fetch("/api/accountant/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ storeId }) }).catch(() => null);
  if (!res?.ok) return false;
  try {
    // выбранный филиал был у другого магазина
    window.localStorage.removeItem("mp_branch");
  } catch {
    // браузер без хранилища: и помнить нечего
  }
  window.location.assign(path);
  return true;
}
