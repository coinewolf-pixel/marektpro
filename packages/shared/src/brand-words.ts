/**
 * Фирма по названию товара. Во многих базах графа «марка» пустая, хотя марка стоит в самом названии
 * («Сигареты jackpot Gold», «Կոնյակ Արարատ»). Какие слова и правда означают марку, решает статистика
 * при сборке базы штрихкодов (tools/barcodes/build.ts); здесь только общее для сборки и сайта чтение слов.
 */

const LETTERS: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  ա: "a", բ: "b", գ: "g", դ: "d", ե: "e", զ: "z", է: "e", ը: "y", թ: "t", ժ: "zh", ի: "i", լ: "l", խ: "kh", ծ: "ts", կ: "k", հ: "h",
  ձ: "dz", ղ: "gh", ճ: "ch", մ: "m", յ: "y", ն: "n", շ: "sh", ո: "o", չ: "ch", պ: "p", ջ: "j", ռ: "r", ս: "s", վ: "v", տ: "t", ր: "r",
  ց: "ts", ւ: "v", փ: "p", ք: "k", օ: "o", ֆ: "f",
};

/** Марки, которые по-русски пишут не по буквам. */
const SPELLED: Record<string, string> = { sigaron: "cigaronne" };

/** Слова названия в одной записи для трёх алфавитов: «Арарат», «ARARAT» и «Արարատ» одно и то же. */
export function brandWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/և/g, "եվ")
    .replace(/ու/g, "u")
    .replace(/[а-яёա-ֆ]/g, (letter) => (letter === "ё" ? "e" : (LETTERS[letter] ?? letter)))
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => SPELLED[word] ?? word);
}

const LONGEST = 4;

/** Марка как ключ для поиска. Пусто, если по ней нельзя узнать марку в названии: слишком коротко, длинно или одни цифры. */
export function brandKey(brand: string): string {
  const words = brandWords(brand);
  const key = words.join(" ");
  return words.length === 0 || words.length > LONGEST || key.length < 3 || !/\p{L}/u.test(key) ? "" : key;
}

/** Все слова и сочетания слов названия, которые могут быть маркой, от длинных к коротким. */
export function brandCandidates(name: string): string[] {
  const words = brandWords(name);
  const found = new Set<string>();
  for (let size = Math.min(LONGEST, words.length); size > 0; size -= 1) {
    for (let at = 0; at + size <= words.length; at += 1) {
      const key = words.slice(at, at + size).join(" ");
      if (key.length > 2) found.add(key);
    }
  }
  return [...found];
}
