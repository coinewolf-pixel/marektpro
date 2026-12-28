/** Вид программы на этом компьютере: выбор живёт в самом окне и не зависит от входа и интернета. */
export type Theme = "dark" | "light";

const NARROW = 1240;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePref(key: "mp_theme" | "mp_menu", value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // вид просто не запомнится
  }
}

export const savedTheme = (): Theme => (read("mp_theme") === "light" ? "light" : "dark");

/** Пока кассир не выбрал сам, на небольшом мониторе меню свёрнуто. */
export const savedMenuMini = (): boolean => (read("mp_menu") ?? (window.innerWidth <= NARROW ? "mini" : "full")) === "mini";

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}
