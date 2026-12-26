export const THEME_STORAGE_KEY = "marketpro.theme";

export type ThemeName = "dark" | "light";

type ThemeListener = () => void;

const listeners = new Set<ThemeListener>();
let currentTheme: ThemeName = "light";

export function normalizeTheme(value: string | null | undefined): ThemeName {
  return value === "dark" ? "dark" : "light";
}

export function readStoredTheme(
  storage: Pick<Storage, "getItem"> | null | undefined = typeof localStorage === "undefined" ? null : localStorage
): ThemeName {
  if (!storage) return "light";
  try {
    return normalizeTheme(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "light";
  }
}

export function persistTheme(
  theme: ThemeName,
  storage: Pick<Storage, "setItem"> | null | undefined = typeof localStorage === "undefined" ? null : localStorage
): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore quota / private-mode write failures; the in-memory theme still applies.
  }
}

export function applyTheme(
  theme: ThemeName,
  root: { setAttribute(name: string, value: string): void; style?: { colorScheme?: string } } | null | undefined =
    typeof document === "undefined" ? null : document.documentElement
): void {
  if (!root) return;
  root.setAttribute("data-theme", theme);
  if (root.style) root.style.colorScheme = theme;
}

export function getTheme(): ThemeName {
  return currentTheme;
}

export function setTheme(theme: ThemeName): void {
  currentTheme = normalizeTheme(theme);
  applyTheme(currentTheme);
  persistTheme(currentTheme);
  for (const listener of listeners) listener();
}

export function toggleTheme(): ThemeName {
  const next = currentTheme === "dark" ? "light" : "dark";
  setTheme(next);
  return next;
}

export function subscribeTheme(listener: ThemeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initTheme(): ThemeName {
  currentTheme = readStoredTheme();
  applyTheme(currentTheme);
  return currentTheme;
}
