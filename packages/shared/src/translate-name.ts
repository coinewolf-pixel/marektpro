import { foldLatin, IE } from "./classifier-search.js";
import { goodsNames } from "./goods-words.js";

/**
 * Простые английские названия («Grapefruit juice», «Sour cream 15%») по-русски и по-армянски: в больших базах импорт
 * подписан по-английски, а в чеке ՀԴՄ и на кассе нужно понятное слово. Переводится только название, понятое целиком.
 * Строка: английское|русское|армянское. «~» чаще вкус, чем товар; «?» вкус, но само по себе тоже товар.
 */
const WORDS = `
juice|сок|հյութ
nectar|нектар|նեկտար
ice cream|мороженое|պաղպաղակ
eskimo|эскимо|էսկիմո
sorbet|сорбет|սորբետ
?milk|молоко|կաթ
condensed milk|сгущённое молоко|խտացրած կաթ
?sour cream|сметана|թթվասեր
whipping cream|сливки для взбивания|հարելու սերուցք
?butter|масло сливочное|կարագ
?cheese|сыр|պանիր
cottage cheese|творог|կաթնաշոռ
cream cheese|сливочный сыр|սերուցքային պանիր
?yogurt|йогурт|յոգուրտ
yoghurt|йогурт|յոգուրտ
kefir|кефир|կեֆիր
matsoni|мацони|մածուն
egg|яйца|ձու
?honey|мёд|մեղր
bread|хлеб|հաց
rye bread|хлеб ржаной|տարեկանի հաց
brown bread|хлеб чёрный|սև հաց
white bread|хлеб белый|սպիտակ հաց
bread stick|хлебные палочки|հացաձողիկներ
cookie|печенье|թխվածքաբլիթ
biscuit|печенье|թխվածքաբլիթ
cracker|крекер|կրեկեր
wafer|вафли|վաֆլի
cake|торт|տորթ
croissant|круассан|կրուասան
rusk|сухари|պաքսիմատ
muffin|кекс|կեքս
pretzel|крендельки|կրենդել
chocolate|шоколад|շոկոլադ
milk chocolate|молочный шоколад|կաթնային շոկոլադ
dark chocolate|тёмный шоколад|մուգ շոկոլադ
white chocolate|белый шоколад|սպիտակ շոկոլադ
chocolate bar|шоколадный батончик|շոկոլադե բատոն
hot chocolate|горячий шоколад|տաք շոկոլադ
candy|конфеты|կոնֆետ
?caramel|карамель|կարամել
marshmallow|маршмеллоу|մարշմելոու
chewing gum|жевательная резинка|մաստակ
lollipop|леденец|սառնաշաքար
halva|халва|հալվա
jam|джем|ջեմ
marmalade|мармелад|մարմելադ
compote|компот|կոմպոտ
?sugar|сахар|շաքար
brown sugar|сахар коричневый|շագանակագույն շաքար
?salt|соль|աղ
?sea salt|соль морская|ծովի աղ
flour|мука|ալյուր
wheat flour|мука пшеничная|ցորենի ալյուր
rice|рис|բրինձ
buckwheat|гречка|հնդկաձավար
oat|овсянка|վարսակ
oatmeal|овсяная каша|վարսակի շիլա
pasta|макароны|մակարոն
spaghetti|спагетти|սպագետտի
noodle|лапша|լապշա
instant noodle|лапша быстрого приготовления|արագ պատրաստվող լապշա
cereal|хлопья|փաթիլներ
corn flake|кукурузные хлопья|եգիպտացորենի փաթիլներ
muesli|мюсли|մյուսլի
granola|гранола|գրանոլա
popcorn|попкорн|պոպկորն
chip|чипсы|չիպս
potato chip|чипсы картофельные|կարտոֆիլի չիպս
crisp|чипсы|չիպս
peanut|арахис|գետնանուշ
roasted peanut|арахис жареный|բոված գետնանուշ
peanut butter|арахисовая паста|գետնանուշի մածուկ
sunflower seed|семечки|արևածաղկի սերմ
pumpkin seed|семечки тыквенные|դդմի սերմ
?almond|миндаль|նուշ
?hazelnut|фундук|պնդուկ
?walnut|грецкий орех|ընկույզ
?pistachio|фисташки|պիստակ
?cashew|кешью|քեշյու
?nut|орехи|ընկույզ
?raisin|изюм|չամիչ
date|финики|արմավ
prune|чернослив|սև սալորաչիր
coffee|кофе|սուրճ
ground coffee|кофе молотый|աղացած սուրճ
instant coffee|кофе растворимый|լուծվող սուրճ
coffee bean|кофе в зёрнах|հատիկավոր սուրճ
cappuccino|капучино|կապուչինո
?cocoa|какао|կակաո
tea|чай|թեյ
black tea|чай чёрный|սև թեյ
green tea|чай зелёный|կանաչ թեյ
herbal tea|чай травяной|խոտաբույսերի թեյ
ice tea|холодный чай|սառը թեյ
iced tea|холодный чай|սառը թեյ
water|вода|ջուր
mineral water|вода минеральная|հանքային ջուր
sparkling water|вода газированная|գազավորված ջուր
spring water|вода родниковая|աղբյուրի ջուր
still water|вода негазированная|չգազավորված ջուր
lemonade|лимонад|լիմոնադ
soda|газировка|գազավորված ըմպելիք
cola|кола|կոլա
kvass|квас|կվաս
energy drink|энергетический напиток|էներգետիկ ըմպելիք
soft drink|напиток|ըմպելիք
drink|напиток|ըմպելիք
beer|пиво|գարեջուր
wine|вино|գինի
red wine|вино красное|կարմիր գինի
white wine|вино белое|սպիտակ գինի
sparkling wine|вино игристое|փրփրուն գինի
vodka|водка|օղի
cognac|коньяк|կոնյակ
brandy|бренди|բրենդի
whisky|виски|վիսկի
whiskey|виски|վիսկի
ketchup|кетчуп|կետչուպ
mayonnaise|майонез|մայոնեզ
mustard|горчица|մանանեխ
sauce|соус|սոուս
tomato sauce|соус томатный|տոմատի սոուս
soy sauce|соевый соус|սոյայի սոուս
tomato paste|томатная паста|տոմատի մածուկ
tkemali|ткемали|տկեմալի
adjika|аджика|աջիկա
vinegar|уксус|քացախ
apple cider vinegar|уксус яблочный|խնձորի քացախ
olive oil|масло оливковое|ձիթապտղի ձեթ
extra virgin olive oil|масло оливковое extra virgin|ձիթապտղի ձեթ extra virgin
sunflower oil|масло подсолнечное|արևածաղկի ձեթ
corn oil|масло кукурузное|եգիպտացորենի ձեթ
vegetable oil|масло растительное|բուսական ձեթ
margarine|маргарин|մարգարին
tuna|тунец|թունա
sardine|сардины|սարդին
salmon|лосось|սաղմոն
smoked salmon|лосось копчёный|ապխտած սաղմոն
caviar|икра|խավիար
fish|рыба|ձուկ
shrimp|креветки|ծովախեցգետին
sausage|колбаса|երշիկ
salami|салями|սալյամի
ham|ветчина|խոզապուխտ
bacon|бекон|բեկոն
chicken|курица|հավի միս
beef|говядина|տավարի միս
pork|свинина|խոզի միս
turkey|индейка|հնդկահավ
olive|оливки|ձիթապտուղ
green olive|оливки зелёные|կանաչ ձիթապտուղ
black olive|маслины|սև ձիթապտուղ
pickle|огурцы маринованные|մարինացված վարունգ
sweet corn|кукуруза консервированная|պահածոյացված եգիպտացորեն
?corn|кукуруза|եգիպտացորեն
green pea|горошек зелёный|կանաչ ոլոռ
bean|фасоль|լոբի
red bean|фасоль красная|կարմիր լոբի
white bean|фасоль белая|սպիտակ լոբի
chickpea|нут|սիսեռ
lentil|чечевица|ոսպ
mushroom|грибы|սունկ
champignon|шампиньоны|շամպինյոն
soup|суп|ապուր
baby food|детское питание|մանկական սնունդ
yeast|дрожжи|խմորիչ
baking powder|разрыхлитель|փխրեցուցիչ
vanilla sugar|сахар ванильный|վանիլային շաքար
starch|крахмал|օսլա
~pepper|перец|պղպեղ
?black pepper|перец чёрный|սև պղպեղ
?paprika|паприка|պապրիկա
?cinnamon|корица|դարչին
shampoo|шампунь|շամպուն
conditioner|бальзам для волос|մազերի բալզամ
shower gel|гель для душа|լոգանքի գել
soap|мыло|օճառ
hand soap|мыло для рук|ձեռքի օճառ
liquid soap|мыло жидкое|հեղուկ օճառ
toothpaste|зубная паста|ատամի մածուկ
toothbrush|зубная щётка|ատամի խոզանակ
mouthwash|ополаскиватель для рта|բերանի ողողման հեղուկ
deodorant|дезодорант|դեզոդորանտ
hand cream|крем для рук|ձեռքի կրեմ
face cream|крем для лица|դեմքի կրեմ
body lotion|лосьон для тела|մարմնի լոսյոն
lipstick|помада|շրթներկ
mascara|тушь для ресниц|թարթիչների տուշ
nail polish|лак для ногтей|եղունգների լաք
toilet paper|туалетная бумага|զուգարանի թուղթ
paper towel|бумажные полотенца|թղթե սրբիչ
napkin|салфетки|անձեռոցիկ
wet wipe|влажные салфетки|թաց անձեռոցիկ
baby wipe|детские влажные салфетки|մանկական թաց անձեռոցիկ
diaper|подгузники|տակդիր
detergent|моющее средство|լվացող միջոց
laundry detergent|средство для стирки|լվացքի միջոց
dishwashing liquid|средство для мытья посуды|սպասք լվանալու հեղուկ
fabric softener|кондиционер для белья|սպիտակեղենի կոնդիցիոներ
cat food|корм для кошек|կատվի կեր
dog food|корм для собак|շան կեր
candle|свеча|մոմ
battery|батарейки|մարտկոց
~apple|яблоко|խնձոր
~pear|груша|տանձ
~orange|апельсин|նարինջ
~lemon|лимон|կիտրոն
~lime|лайм|լայմ
~grapefruit|грейпфрут|գրեյպֆրուտ
~mandarin|мандарин|մանդարին
~tangerine|мандарин|մանդարին
~peach|персик|դեղձ
~apricot|абрикос|ծիրան
~plum|слива|սալոր
~cherry|вишня|բալ
~sweet cherry|черешня|կեռաս
~cornelian cherry|кизил|հոն
~strawberry|клубника|ելակ
~raspberry|малина|ազնվամորի
~blueberry|черника|հապալաս
~blackberry|ежевика|մոշ
~blackcurrant|чёрная смородина|սև հաղարջ
~cranberry|клюква|լոռամիրգ
~pomegranate|гранат|նուռ
~grape|виноград|խաղող
~banana|банан|բանան
~kiwi|киви|կիվի
~mango|манго|մանգո
~pineapple|ананас|արքայախնձոր
~coconut|кокос|կոկոս
~melon|дыня|սեխ
~watermelon|арбуз|ձմերուկ
~fig|инжир|թուզ
~quince|айва|սերկևիլ
~persimmon|хурма|խուրմա
~fruit|фрукты|միրգ
~berry|ягоды|հատապտուղ
~tropical|тропик|տրոպիկ
~multifruit|мультифрукт|մուլտիֆրուկտ
~tomato|томат|լոլիկ
~carrot|морковь|գազար
~potato|картофель|կարտոֆիլ
~onion|лук|սոխ
~garlic|чеснок|սխտոր
~cucumber|огурец|վարունգ
~vanilla|ваниль|վանիլ
~mint|мята|անանուխ
~ginger|имбирь|կոճապղպեղ
~tarragon|тархун|թարխուն
~rose|роза|վարդ
~lavender|лаванда|նարդոս
~aloe vera|алоэ вера|ալոե վերա
~zero|без сахара|առանց շաքարի
~sugar free|без сахара|առանց շաքարի
~gluten free|без глютена|առանց գլյուտենի
~wafer cup|вафельный стаканчик|վաֆլե բաժակ
~wafer cone|вафельный рожок|վաֆլե եղջերիկ
~100|100%|100%
cashew butter|паста из кешью|քեշյուի մածուկ
almond butter|миндальная паста|նուշի մածուկ
~chocolate chip|кусочки шоколада|շոկոլադի կտորներ
~cocoa butter|масло какао|կակաոյի յուղ
cocoa bean|какао-бобы|կակաոյի հատիկներ
baking soda|сода пищевая|կերակրի սոդա
energy bar|энергетический батончик|էներգետիկ բատոն
protein bar|протеиновый батончик|պրոտեինային բատոն
eau de parfum|парфюмерная вода|օծանելաջուր
eau de toilette|туалетная вода|հարդարաջուր
fish oil|рыбий жир|ձկան յուղ
potato starch|крахмал картофельный|կարտոֆիլի օսլա
corn starch|крахмал кукурузный|եգիպտացորենի օսլա
orange juice|сок апельсиновый|նարնջի հյութ
apple juice|сок яблочный|խնձորի հյութ
cherry juice|сок вишнёвый|բալի հյութ
peach juice|сок персиковый|դեղձի հյութ
tomato juice|сок томатный|լոլիկի հյութ
grape juice|сок виноградный|խաղողի հյութ
pomegranate juice|сок гранатовый|նռան հյութ
grapefruit juice|сок грейпфрутовый|գրեյպֆրուտի հյութ
pineapple juice|сок ананасовый|արքայախնձորի հյութ
lemon juice|сок лимонный|կիտրոնի հյութ
smetana|сметана|թթվասեր
smoked sausage|колбаса копчёная|ապխտած երշիկ
smoked cheese|сыр копчёный|ապխտած պանիր
smoked chicken|курица копчёная|ապխտած հավ
`;

/** Только связывают слова: в переводе они не нужны. */
const GLUE = new Set("with and in of the a an flavour flavored flavoured flavor aroma taste from".split(" "));
/** Пишутся латиницей и на русских, и на армянских ценниках. */
const AS_IS = new Set("classic original natural light organic premium extra mini maxi max bio ultra".split(" "));
const UNITS: Record<string, [string, string]> = { ml: ["мл", "մլ"], l: ["л", "լ"], g: ["г", "գ"], gr: ["г", "գ"], kg: ["кг", "կգ"], pcs: ["шт", "հատ"], pc: ["шт", "հատ"] };
const LONGEST = 5;
/** Больше слов это уже описание, а не название. */
const MOST_PARTS = 4;

interface Word {
  ru: string;
  hy: string;
  /** Чаще вкус или добавка, чем сам товар: «Cherry chocolate» это шоколад. */
  extra: boolean;
  /** Одно это слово уже товар: «Honey», «Milk». А «Cherry» может быть и соком, и йогуртом. */
  alone: boolean;
  /** Слово из goods-words.ts: только сам товар. Рядом с другим товаром («Chicken schnitzel burger») смысл фразы уже не угадать. */
  own?: boolean;
}

let words: Map<string, Word> | null = null;
const single = (word: string): string =>
  word.length < 4 ? word : IE.test(word) ? word.slice(0, -1) : word.endsWith("ies") ? `${word.slice(0, -3)}y` : /(ch|sh|x|ss|o)es$/.test(word) ? word.slice(0, -2) : word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
const keyOf = (parts: readonly string[]): string => parts.map(single).join(" ");

function dictionary(): Map<string, Word> {
  if (words) return words;
  words = new Map(
    WORDS.trim().split("\n").map((line) => {
      const [en = "", ru = "", hy = ""] = line.replace(/^[~?]/, "").split("|");
      return [keyOf(en.split(" ")), { ru, hy, extra: /^[~?]/.test(line), alone: !line.startsWith("~") }];
    })
  );
  for (const { ru, hy, en } of goodsNames()) {
    for (const name of hy === "==" ? [] : en) {
      const key = keyOf(name.split(" "));
      if (!words.has(key)) words.set(key, { ru: ru[0]!, hy, extra: false, alone: true, own: true });
    }
  }
  return words;
}

/**
 * Название на двух языках или null, если хоть одно слово непонятно: тогда остаётся как на упаковке.
 * Сначала сам товар, потом вкус, марка и вес, как на ценнике: «Мороженое ваниль, 80 г».
 */
export function translateName(name: string, brand = ""): { nameHy: string; nameRu: string } | null {
  if (!/^[\p{Script=Latin}\p{N}\s.,%&'’()\-+/]+$/u.test(name)) return null;
  const marks = new Set(foldLatin(brand).match(/[a-z0-9]+/g) ?? []);
  const goods: Word[] = [];
  const kept: string[] = [];
  const tail: Array<[string, string]> = [];
  let head: Word | null = null;
  // «Milk chocolate, almond», «Ice cream with nuts»: сам товар назван в первой части
  const sections = foldLatin(name).split(/\s[-+/&]\s|,\s|\s(?=with\s|in\s|and\s)/);
  for (const section of sections) {
    const parts = section.match(/\d+([.,]\d+)?\s?%|\d+([.,]\d+)?\s?(ml|l|gr|g|kg|pcs|pc)\b|\d+([.,]\d+)?|[a-z]+/g) ?? [];
    for (let at = 0; at < parts.length; ) {
      const part = parts[at]!;
      const measure = /^(\d+(?:[.,]\d+)?)\s?(ml|l|gr|g|kg|pcs|pc|%)$/.exec(part);
      if (measure) {
        const [, amount = "", unit = ""] = measure;
        tail.push(unit === "%" ? [`${amount}%`, `${amount}%`] : [`${amount} ${UNITS[unit]![0]}`, `${amount} ${UNITS[unit]![1]}`]);
        at += 1;
        continue;
      }
      let size = Math.min(LONGEST, parts.length - at);
      while (size > 0 && !dictionary().has(keyOf(parts.slice(at, at + size)))) size -= 1;
      const word = size > 0 ? dictionary().get(keyOf(parts.slice(at, at + size)))! : null;
      if (word) {
        if (!goods.includes(word)) goods.push(word);
        // последнее слово главное: «strawberry milk chocolate»
        if (section === sections[0] && !word.extra) head = word;
        at += size;
      } else if (AS_IS.has(part)) {
        kept.push(part[0]!.toUpperCase() + part.slice(1));
        at += 1;
      } else if (GLUE.has(part) || marks.has(part)) at += 1;
      else return null;
    }
  }
  if (goods.length === 0 || goods.length > MOST_PARTS) return null;
  // «Strawberry yogurt»: йогурт бывает и вкусом, но здесь он назван последним, а остальное только вкусы
  const last = goods.at(-1)!;
  const main = head ?? (last.alone && goods.every((word) => word === last || !word.alone) ? last : null);
  if (!main) return null;
  const rest = goods.filter((word) => word !== main);
  if ([main, ...rest].some((word) => word.own) && rest.some((word) => !word.extra)) return null;
  const build = (side: "ru" | "hy") => {
    const text = [main[side], ...rest.map((word) => word[side]), ...kept, brand.trim(), ...tail.map((item) => item[side === "ru" ? 0 : 1])].filter(Boolean).join(" ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  return { nameRu: build("ru"), nameHy: build("hy") };
}

/**
 * Как тот же товар называют на других языках: слово из списка выше|французский, немецкий, турецкий, итальянский, испанский, сербский, польский …
 * По этим словам товар только узнаётся; само название остаётся таким, как на упаковке.
 */
const SYNONYMS = `
juice|jus,saft,succo,zumo,sok,suyu,meyve suyu,suc
nectar|nektar,nectar
jam|confiture,konfiture,konfitüre,marmelade,marmellata,confettura,mermelada,dzem,pekmez,recel,preserve,fruit spread
honey|miel,honig,miele,miod,med,bal
milk|lait,milch,latte,leche,mleko,sut,mlijeko
butter|beurre,burro,mantequilla,maslac,puter,tereyagi
cheese|fromage,käse,kase,formaggio,queso,sir,ser,peynir,mozzarella,cheddar,gouda,parmesan,feta,halloumi,camembert,brie,emmental,parmigiano
yogurt|yaourt,joghurt,jogurt,yogur,yogurt
cottage cheese|quark,hüttenkäse,twarog
ice cream|glace,eis,gelato,helado,sladoled,dondurma,lody
cookie|biscuits,keks,kekse,biscotti,galletas,ciastka,biskuvi,biscuit,digestive
wafer|gaufrette,waffel,waffeln,gofret,napolitanke
bread|pain,brot,pane,pan,hleb,hljeb,chleb,ekmek,toast,baguette,brioche,ciabatta
cake|gateau,kuchen,torta,tarta,kolac
chocolate|chocolat,schokolade,cioccolato,cokolada,czekolada,cikolata
candy|bonbon,bonbons,caramelle,caramelos,bombone,cukierki,sekerleme
pasta|nudeln,pates,makaron,testenina,makarna,penne,fusilli,farfalle,macaroni,tagliatelle,linguine,rigatoni,vermicelli,lasagna,lasagne
rice|riz,reis,riso,arroz,pirinac,ryz,pirinc
flour|farine,mehl,farina,harina,brasno,maka,un
sugar|sucre,zucker,zucchero,azucar,secer,cukier,seker
salt|sel,salz,sale,sal,tuz
coffee|cafe,kaffee,caffe,kafa,kawa,kahve,espresso,arabica
tea|the,thé,tee,te,caj,herbata,cay,infusion
water|eau,wasser,acqua,agua,voda,woda,su
beer|biere,bier,birra,cerveza,pivo,piwo,bira,lager,pilsner
wine|vin,wein,vino,wino,sarap,chardonnay,merlot,cabernet,sauvignon,pinot,riesling,prosecco
olive oil|huile d olive,olio d oliva,olio extra vergine,olio extravergine di oliva,aceite de oliva,olivenol,zeytinyagi,maslinovo ulje
sunflower oil|huile de tournesol,aceite de girasol,suncokretovo ulje,sonnenblumenol,aycicek yagi
vinegar|vinaigre,essig,aceto,vinagre,sirce,ocet,sirke
sauce|salsa,sosse,soße,sugo,umak,sos
mustard|moutarde,senf,senape,mostaza,senf,musztarda,hardal
mayonnaise|majonez,mayonesa,maionese,mayonez
soup|soupe,suppe,zuppa,sopa,supa,zupa,corba,veloute,bouillon
tuna|thon,thunfisch,tonno,atun,tunjevina,ton baligi
sausage|saucisse,wurst,salsiccia,salchicha,kobasica,kielbasa,sosis,sucuk,bratwurst,saucisson,chorizo
ham|jambon,schinken,prosciutto,jamon,sunka,szynka
chicken|poulet,huhn,hähnchen,pollo,piletina,kurczak,tavuk
pate|terrine,rillettes,leberwurst,pasteta
olive|oliven,aceitunas,masline,oliwki,zeytin
chip|croustilles,patatine,papas fritas,cips,chipsy
muesli|müsli,musli
cereal|cereales,cerealien,cereali,zitarice
oatmeal|flocons d avoine,haferflocken,avena,porridge
peanut butter|beurre de cacahuete,erdnussbutter,kikiriki puter
chocolate spread|pate a tartiner,crema spalmabile,nocciolata
shampoo|shampooing,shampooin,champu,sampon,szampon,sampuan
conditioner|apres shampooing,balsam,regenerator,acondicionador
shower gel|gel douche,duschgel,bagnoschiuma,gel de ducha,gel za tusiranje,zel pod prysznic,dus jeli
soap|savon,seife,sapone,jabon,sapun,mydlo,sabun
toothpaste|dentifrice,zahnpasta,dentifricio,pasta za zube,pasta do zebow,dis macunu
toothbrush|brosse a dents,zahnburste,spazzolino,cetkica za zube
deodorant|desodorant,deodorante,dezodorans,dezodorant,antiperspirant,deo spray,deo
eau de parfum|edp
eau de toilette|edt
perfume|parfum,parfüm,profumo,perfumes,parfums
diaper|couches,windeln,pannolini,pelene,pieluchy,bebek bezi
cat food|katzenfutter,nourriture pour chat,hrana za macke,karma dla kota
dog food|hundefutter,hrana za pse,karma dla psa
fabric softener|weichspuler,adoucissant,omeksivac,yumusatici
`;

interface Spotted {
  hy: string;
  ru: string;
  rest: string;
}

let spotted: Map<string, string> | null = null;

/** Ключ, под которым слово «confiture» лежит в словаре: «jam». */
function synonyms(): Map<string, string> {
  if (spotted) return spotted;
  spotted = new Map();
  for (const line of SYNONYMS.trim().split("\n")) {
    const [en = "", others = ""] = line.split("|");
    for (const other of others.split(",")) spotted.set(keyOf(foldLatin(other).match(/[a-z]+/g) ?? []), keyOf(en.split(" ")));
  }
  return spotted;
}

const LINK = new Set("de la le les l d du des di del della dei of and et und en a au aux the with mit con al alla za od".split(" "));

/**
 * Сам товар, названный в чужом названии, и то, что осталось на упаковке: «Ultimate Addiction Body Mist» → «спрей для тела» и «Ultimate Addiction».
 * fits отвечает, этот ли товар: в «Honey & milk soap» узнаются и мёд, и мыло, а код у товара один.
 */
export function goodsPhrase(name: string, fits: (phrase: string) => boolean): Spotted | null {
  const tokens = [...name.matchAll(/[\p{L}\p{M}]+/gu)].map((match) => ({ word: foldLatin(match[0]).replace(/[^a-z]/g, ""), from: match.index, to: match.index + match[0].length }));
  let best: { at: number; size: number; word: Word } | null = null;
  for (let at = 0; at < tokens.length; at += 1) {
    for (let size = Math.min(LONGEST, tokens.length - at); size > 0; size -= 1) {
      const key = keyOf(tokens.slice(at, at + size).map((token) => token.word));
      const word = dictionary().get(key) ?? dictionary().get(synonyms().get(key) ?? "");
      if (!word || !word.alone || (best && size < best.size) || !fits(word.ru)) continue;
      best = { at, size, word };
      break;
    }
  }
  if (!best) return null;
  const { at, size, word } = best;
  const [first, last] = [tokens[at]!, tokens[at + size - 1]!];
  // из середины слово не вынимаем: «Chocolate cookies with nuts» без «cookies» станет непонятно чем
  let rest = name;
  if (at + size === tokens.length || at === 0) {
    rest = `${name.slice(0, first.from)} ${name.slice(last.to)}`;
    const words = rest.trim().split(/(?<=[\s'’])/);
    while (at === 0 && words.length > 0 && LINK.has(foldLatin(words[0]!).replace(/[^a-z]/g, ""))) words.shift();
    rest = words.join("");
  }
  return { hy: word.hy.charAt(0).toUpperCase() + word.hy.slice(1), ru: word.ru, rest: rest.replace(/\s+/g, " ").trim() };
}
