# Открытая база штрихкодов

Один файл SQLite: штрихкод → название, фирма (марка), раздел. По нему MarketPro сам заполняет карточку товара, когда магазин сканирует незнакомый код.

| Источник | Что в нём | Условия |
| --- | --- | --- |
| [Universe-HTT](https://github.com/papyrussolution/UhttBarcodeReference) | 5,7 млн штрихкодов, названия в основном на русском | Автор разрешает использовать как угодно ([статья](https://habr.com/ru/articles/420585/)) |
| [catalog.app](https://github.com/aioke/barcodes) | 1,8 млн непродовольственных товаров с российского рынка | Без ограничений и условий ([статья](https://habr.com/ru/articles/699606/)) |
| [Open Food Facts](https://world.openfoodfacts.org/data) и Open Products / Beauty / Pet Food Facts | 5,1 млн товаров со всего мира, обновляется каждый день | [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/): указать источник и открыть собранную базу на тех же условиях |
| [Сербия, data.gov.rs](https://data.gov.rs) | 200 тыс. товаров из прайсов, которые сети обязаны публиковать: продукты, косметика, хозтовары, зоотовары | [Лицензия портала](https://data.gov.rs/sr/terms/): и для коммерции, указать издателя, адрес и дату |
| [Британская Колумбия, BC Liquor Stores](https://catalogue.data.gov.bc.ca/dataset/bc-liquor-store-product-price-list-historical-prices) | 7,8 тыс. вин, крепкого алкоголя и пива | [Open Government Licence – British Columbia](https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc) |
| [riechtteuer.com](https://github.com/vincent-vonberg-cloud/riechtteuer-data) | 16,8 тыс. духов | CC BY 4.0 |
| [Реестр лекарств Франции](https://base-donnees-publique.medicaments.gouv.fr/telechargement) | 20,9 тыс. упаковок | Licence ouverte: указать источник и дату, не искажать |
| [USDA FoodData Central](https://fdc.nal.usda.gov/download-datasets) | 430 тыс. продуктов США | Общественное достояние (CC0) |
| [`armenia.csv`](armenia.csv) | Армянские товары, которых нет в больших базах | Каждый код найден на открытой странице, адрес рядом. Строка может и дополнить товар, у которого в большой базе нет марки |

Издатели, адреса и даты загрузки каждого файла лежат рядом: https://marketpro.am/data/barcodes-sources.json. Contains information licensed under the Open Government Licence – British Columbia.

Не используются: каталоги магазинов, где условия сайта запрещают копирование, и архивы, платные для коммерции (cijene.dev).

Поэтому готовый файл распространяется по лицензии **ODbL 1.0** и доступен каждому: https://marketpro.am/data/barcodes.db.gz (описание: `/data/barcodes.json`). Contains information from Open Food Facts, made available under the Open Database License.

## Как собирается

Workflow «Barcode base» раз в месяц (или вручную: Actions → Barcode base → Run workflow) скачивает источники и запускает

```bash
node tools/barcodes/build.ts <папка с источниками> barcodes.db
```

- `clean.ts`: проверка контрольной цифры, чистка названий и марок. Ничего не додумывается.
- Отбрасываются коды, которые у разных магазинов означают разное (весы, внутренние, купоны), книги, диски, товары для взрослых, американские коды без раздела, названия без букв, понятных в Армении.
- Если код есть в нескольких источниках, берётся название на русском или армянском, с весом или объёмом. Источники на других языках (Сербия, Канада, Франция, США) только добавляют новые коды и готовое название не меняют.
- Раздел, которого нет в источнике, ставится только по первому слову названия: «Сигареты …», «Коньяк …», «Pivo …».
- Если товаров вышло меньше порога, сборка останавливается и старая база остаётся.

## Где используется

- Сборка кладёт файл на сайт сама (`.github/scripts/publish-to-site.mjs`), сайт (`apps/cloud/src/lib/open-catalog.ts`) сверяет SHA-256 и распаковывает его в `STORAGE_DIR`. Состояние и кнопка: `/admin/catalog`.
- `GET /api/catalog/lookup?barcode=…` сначала ищет в общей базе магазинов, потом здесь, потом спрашивает внешние каталоги (`barcode-online.ts`): [Национальный каталог товаров Казахстана](https://nct.gov.kz) (открытый метод `search_ofd`, 120 запросов в минуту) и [barcode.tn3w.dev](https://barcode.tn3w.dev) (ODbL 1.0). Наружу уходит только штрихкод. Ответ запоминается в `barcodes-asked.db`, ненайденные коды видны в `/admin/catalog`. Касса Windows и приложение спрашивают этот же адрес; без интернета товар заводят вручную.
- Код ԱՏԳ ԱԱ подставляется, только если у всех товаров раздела он один (`data/classifiers/category_atg.json`). В остальных случаях код выбирает человек.

## Фирма из названия

У каждого пятого товара графа «марка» пустая, хотя марка стоит в самом названии. `brands.ts` заполняет её по статистике: слово считается маркой, если почти у всех товаров с этим словом именно она и указана. Проверено на товарах с известной маркой: верно 98,8 из 100. Та же таблица слов (`brand_word`) лежит в базе, и сайт по ней узнаёт марку в названиях, которые пишут магазины.
