/** Кабинет открыт не в браузере, а в окне нашей программы: кассы или программы бухгалтера. */
export interface Program {
  kind: "till" | "accountant";
  version: string | null;
}

export function programOf(userAgent: string): Program | null {
  if (!/\bElectron\//.test(userAgent)) return null;
  const version = /marketpro\S*?\/(\d+\.\d+\.\d+)/i.exec(userAgent)?.[1] ?? null;
  return { kind: /MarketPro-?Accountant/i.test(userAgent) ? "accountant" : "till", version };
}

/** Файл, в котором написана последняя версия этой программы. */
export const programFeed = (kind: Program["kind"]) => `/api/desktop/updates/${kind === "till" ? "latest" : "accountant"}.yml`;
export const feedVersion = (yml: string): string | null => /^version:\s*['"]?(\d+\.\d+\.\d+)/m.exec(yml)?.[1] ?? null;

export function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i += 1) if (a![i] !== b![i]) return a![i]! > b![i]!;
  return false;
}
