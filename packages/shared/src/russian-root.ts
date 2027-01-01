const ENDING = /(ыми|ими|ого|его|ому|ему|ый|ий|ой|ая|яя|ое|ее|ые|ие|ых|их|ую|юю|ами|ями|ам|ям|ах|ях|ов|ев|ей|ом|ем|а|я|о|е|ы|и|у|ю|ь)$/;
/** Разные слова с одинаковым корнем: «печень» и «печенье», «зелень» и «зелёный», «лет» и «лето». */
const ALIKE: Record<string, string> = { печень: "печень!", печенью: "печень!", печени: "печень!", зелень: "зелень!", зеленью: "зелень!", зелени: "зелень!", лето: "лето!", столов: "столов" };

/** «Сливочное», «сливочный», «сливочного» одно слово. */
export function russianRoot(word: string): string {
  const plain = word.toLowerCase().replace(/ё/g, "е");
  const cut = plain.replace(ENDING, "");
  return ALIKE[plain] ?? (cut.length >= 3 ? cut : plain);
}

/** Корни русских слов названия. */
export function russianRoots(name: string): string[] {
  return (name.match(/[а-яё]{2,}/gi) ?? []).map(russianRoot);
}
