import { cookies } from "next/headers";

export type Theme = "dark" | "light";

export async function getUiPrefs(): Promise<{ theme: Theme; menuMini: boolean }> {
  const jar = await cookies();
  return { theme: jar.get("mp_theme")?.value === "light" ? "light" : "dark", menuMini: jar.get("mp_menu")?.value === "mini" };
}
