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

/** Марки, которые по-русски и по-армянски пишут не по буквам: «Нескафе» и «Նեսկաֆե» это Nescafe. */
const SPELLED = new Map(Object.entries({
  aktimel: "actimel", aktivia: "activia", aktiviya: "activia", akhmad: "ahmad", baunti: "bounty", bondyuel: "bonduelle", danon: "danone", dzhakobs: "jacobs", jakobs: "jacobs", yakobs: "jacobs",
  feyri: "fairy", grinfild: "greenfield", kamel: "camel", kemel: "camel", khaggis: "huggies", khuggis: "huggies", khaynts: "heinz", kheynts: "heinz", khayneken: "heineken", kheyneken: "heineken",
  kolgeyt: "colgate", leys: "lays", leyz: "lays", neskafe: "nescafe", niveya: "nivea", parlament: "parliament", rafaello: "raffaello", rafayelo: "raffaello", redbul: "red bull", redbull: "red bull",
  fruktis: "fructis", garner: "garnier", garnyer: "garnier", panten: "pantene", dav: "dove", rekson: "rexona", pempers: "pampers", lakalyut: "lacalut", sensodayn: "sensodyne", olveys: "always", oldspays: "old spice", lavatstsa: "lavazza", makkofe: "maccoffee", chibo: "tchibo",
  milki: "milky", chupachups: "chupa chups", pringls: "pringles", chitos: "cheetos", kheynz: "heinz", khaynz: "heinz", shveps: "schweppes", sigaron: "cigaronne", snikers: "snickers", sprayt: "sprite", starbaks: "starbucks", tayd: "tide", tviks: "twix", vinston: "winston", zhillett: "gillette",
}));
/** То же для марок из двух слов. */
const SPELLED_PAIRS = new Map([["koka kola", "coca cola"], ["kit kat", "kitkat"], ["old spays", "old spice"], ["red bul", "red bull"], ["tik tak", "tic tac"], ["khed sholders", "head shoulders"], ["khed shoulders", "head shoulders"]]);

/** Слова названия в одной записи для трёх алфавитов: «Арарат», «ARARAT» и «Արարատ» одно и то же. */
export function brandWords(text: string): string[] {
  const words = text
    .toLowerCase()
    // «Lay's», «Lay S» и «Lays»
    .replace(/([a-z]{2})(?:['’`´]| (?=s(?![a-z'’])))s(?![a-z])/g, "$1s")
    .replace(/և/g, "եվ")
    .replace(/ու/g, "u")
    .replace(/[а-яёա-ֆ]/g, (letter) => (letter === "ё" ? "e" : (LETTERS[letter] ?? letter)))
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const out: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const pair = at + 1 < words.length ? SPELLED_PAIRS.get(`${words[at]} ${words[at + 1]}`) : undefined;
    if (pair) at += 1;
    out.push(...(pair ?? SPELLED.get(words[at]!) ?? words[at]!).split(" "));
  }
  return out;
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

/** Латинские слова русского названия, похожие на имя: «Щетка crmix 2892» → crmix. Артикулы («prgl-12s») и короткие сокращения не в счёт. */
export function latinNames(name: string): string[] {
  return /[а-яё]/i.test(name) ? [...new Set(name.match(/(?<![\p{L}\d.-])[A-Za-z]{4,}(?![\p{L}\d.-])/gu) ?? [])] : [];
}

/**
 * Марки с обычным для других товаров словом: «camel» ещё и цвет, «fairy» фея, «corona» корона. По статистике их не узнать,
 * поэтому марка засчитывается, только если сам товар из той же группы ԱՏԳ: сигареты Camel, а не сумка цвета camel.
 */
const FAMOUS = new Map(
  "24|Camel,Kent,Bond|34|Fairy,Ariel,Vanish,Finish,Losk|18|Kinder,Mars,Ferrero Rocher|19|Oreo|17|Orbit|22|Heineken,Corona,Amstel|33|Fructis=Garnier Fructis,Elseve=L'Oréal Elseve,Schauma,Timotei"
    .split("|")
    .flatMap((part, at, all) => (at % 2 ? part.split(",").map((entry): [string, { name: string; group: string }] => {
      // «Fructis=Garnier Fructis»: в названии стоит линейка, а марка длиннее
      const [word = "", name = word] = entry.split("=");
      return [brandKey(word), { name, group: all[at - 1]! }];
    }) : []))
);

/** Известная марка в названии. Код ԱՏԳ узнаём, только когда такое слово встретилось. Пусто, если товар из другой группы. */
export function famousBrand(name: string, atgCode: () => string): string {
  const brand = brandCandidates(name).map((word) => FAMOUS.get(word)).find(Boolean);
  return brand && atgCode().startsWith(brand.group) ? brand.name : "";
}
