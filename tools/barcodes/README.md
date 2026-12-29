# Открытая база штрихкодов

Один файл SQLite: штрихкод → название, фирма (марка), раздел. По нему MarketPro сам заполняет карточку товара, когда магазин сканирует незнакомый код.

| Источник | Что в нём | Условия |
| --- | --- | --- |
| [Universe-HTT](https://github.com/papyrussolution/UhttBarcodeReference) | 5,7 млн штрихкодов, названия в основном на русском | Автор разрешает использовать как угодно ([статья](https://habr.com/ru/articles/420585/)) |
| [catalog.app](https://github.com/aioke/barcodes) | 1,8 млн непродовольственных товаров с российского рынка | Без ограничений и условий ([статья](https://habr.com/ru/articles/699606/)) |
| [Open Food Facts](https://world.openfoodfacts.org/data) и Open Products / Beauty / Pet Food Facts | 5,1 млн товаров со всего мира, обновляется каждый день | [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/): указать источник и открыть собранную базу на тех же условиях |

Поэтому готовый файл распространяется по лицензии **ODbL 1.0** и лежит в открытом [выпуске `barcodes`](https://github.com/coinewolf-pixel/marektpro/releases/tag/barcodes). Contains information from Open Food Facts, made available under the Open Database License.

## Как собирается

Workflow «Barcode base» раз в месяц (или вручную: Actions → Barcode base → Run workflow) скачивает источники и запускает

```bash
node tools/barcodes/build.ts <папка с источниками> barcodes.db
```

- `clean.ts`: проверка контрольной цифры, чистка названий и марок. Ничего не додумывается.
- Отбрасываются коды, которые у разных магазинов означают разное (весы, внутренние, купоны), книги, диски, товары для взрослых, американские коды без раздела, названия без букв, понятных в Армении.
- Если код есть в нескольких источниках, берётся название на русском или армянском, с весом или объёмом.
- Если товаров вышло меньше порога, сборка останавливается и старая база остаётся.

## Где используется

- Сайт скачивает файл сам (`apps/cloud/src/lib/open-catalog.ts`), сверяет SHA-256 и кладёт в `STORAGE_DIR`. Раз в 6 часов проверяет, нет ли новой. Состояние и кнопка: `/admin/catalog`.
- `GET /api/catalog/lookup?barcode=…` сначала ищет в общей базе магазинов, потом здесь. Касса Windows и приложение спрашивают этот же адрес; без интернета товар заводят вручную.
- Код ԱՏԳ ԱԱ подставляется, только если у всех товаров раздела он один (`data/classifiers/category_atg.json`). В остальных случаях код выбирает человек.
