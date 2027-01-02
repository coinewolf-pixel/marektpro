# MarketPro Architecture (`marketpro.am`)

MarketPro is an **offline-first retail POS & warehouse SaaS** designed specifically for Armenian shops and markets (grocery, minimarkets, supermarkets, apparel, hardware, auto parts).

---

## 1. High-Level Topology

```text
┌────────────────────────────────────────────────────────────────────┐
│  SHOP LAN (Works 100% Offline)                                     │
│                                                                    │
│  ┌────────────────────────────────────┐    TCP (3DES/ECB/PKCS7)    │
│  │  apps/desktop (Windows .exe)       │ ─────────────────────────► │ Physical ՀԴՄ
│  │  Electron + Vite + React           │                            │ (SRC Integration Mode)
│  │  ├─ SQLite (better-sqlite3, WAL)   │    USB HID / Serial        │
│  │  ├─ Local Barcode & Queue Engine   │ ◄───────────────────────── │ Barcode Scanner / Scale
│  │  └─ Background Sync Worker         │                            │
│  └───────────────┬────────────────────┘                            │
└──────────────────┼─────────────────────────────────────────────────┘
                   │ HTTPS (Idempotent Outbox Push / Catalog Pull)
                   ▼
┌────────────────────────────────────────────────────────────────────┐
│  CLOUD (apps/cloud — Next.js App Router + PostgreSQL / Prisma)     │
│  ├─ Multi-tenant Organizations, Stores, Terminals, Users (RBAC)    │
│  ├─ /api/sync/push  — Idempotent outbox ingestion                  │
│  ├─ /api/sync/pull  — Delta catalog, prices, classifiers, RBAC     │
│  └─ Owner Backoffice — Inventory, Suppliers, Margin, Analytics     │
└────────────────────────────────────────────────────────────────────┘
```

---

## 2. Monorepo Packages

### `packages/hdm-protocol` (`@marketpro/hdm-protocol`)
Single source of truth for Armenia SRC ՀԴՄ fiscal logic shared by desktop and cloud:
- **`constants.ts`**: Verified wire operation codes (`HDM_OP`), protocol magic header (`D5 80 D4 B4 D5 84`), and receipt modes (`mode: 2` itemized).
- **`refund.ts`**: `calculateRefundSplit()` — exact AMD rounding for cash, card, and proportional mixed-payment refunds with remaining-balance caps.
- **`payload.ts`**: `buildSalePayload()` and `buildReturnPayload()` — enforces valid 4-digit `ԱՏԳ ԱԱ` or `ԱԴԳՏ` code, positive `dep`, config-driven `useExtPOS`, and omits zero-value discount fields.

### `packages/shared` (`@marketpro/shared`)
Shared domain rules across desktop and cloud:
- **`barcode.ts`**: EAN-13 weight barcode parser (prefixes `20–29`, PLU extraction, kg weight conversion, EAN-13 check digit verification) and multi-barcode product matcher.
- **`rbac.ts`**: `ROLE_PERMISSIONS` and `hasPermission()` for `cashier`, `manager`, and `owner`.
- **`sync.ts`**: `OutboxEvent` contract and UUID v4 `idempotencyKey` generator.
- **`i18n.ts`**: Strictly typed Armenian (`hy`) and Russian (`ru`) dictionary with automated key-parity tests.

---

## 3. Desktop Till (`apps/desktop`)
- **Runtime:** Electron main process + sandboxed preload IPC bridge + Vite/React renderer.
- **Packaging:** `electron-builder` targeting Windows NSIS installer (`.exe`, x64).
- **Storage:** Local SQLite (`better-sqlite3` in WAL mode). Schema in `apps/desktop/db/schema.sql`:
  - `products`, `product_barcodes` (supports multiple barcodes per SKU + weight PLUs)
  - `shifts`, `receipts`, `receipt_items`, `cash_ops`
  - `held_queues` (multi-queue / parked customer baskets)
  - `outbox_events` (durable sync queue with `idempotency_key`, `status`, `attempts`, `last_error`)
- **Fiscal Printing:** Direct LAN TCP connection from Electron main process to the shop's physical ՀԴՄ via 3DES/ECB/PKCS7 framing — zero cloud round-trip required at checkout.
- **Offline Guarantee:** If internet drops, checkout, returns, held queues, and ՀԴՄ printing continue uninterrupted. `outbox_events` drains automatically with exponential backoff once connectivity returns.

---

## 4. Cloud SaaS (`apps/cloud`)
- **Runtime:** Next.js App Router + TypeScript + PostgreSQL + Prisma ORM (`apps/cloud/prisma/schema.prisma`).
- **Multi-tenancy:** Every table is scoped by `organizationId` and `storeId`.
- **Idempotent Sync (`/api/sync/push`):** Accepts batches of `OutboxEvent` records from desktop tills, deduplicating strictly on `idempotencyKey` (`@unique`) so retries never double-count revenue or stock deductions.
- **Security & RBAC:** Every route handler and server action checks `hasPermission(session.role, requiredPermission)`. Cashiers never receive cost prices or supplier invoices in API payloads.

---

## 5. Official Classifiers (`data/classifiers/`)
- `atg_aa_2026_official.json` — 1,228 official 4-digit `ԱՏԳ ԱԱ` goods headings (HY + RU, SRC ExIm / EAEU TN VED 2026).
- `adgt_services_official.json` — 571 `ԱԴԳՏ` classes (322 `kind: "service"` classes, RA Minister of Economy Order N 875-N).
Bundled directly into both desktop SQLite seed and cloud database so offline classifier search works immediately.

---

## 6. Retail Hardware Peripheral Layer (`apps/desktop/src/devices/`)

| Peripheral | Module | Transport / Protocol | Purpose |
|---|---|---|---|
| **Barcode Scanner** | `src/devices/scanner.ts` | USB HID keyboard-wedge (global listener + auto-focus) | Fast SKU & weight label scanning without losing focus |
| **Electronic Scales** | `src/devices/scales.ts` | RS-232 / USB-Serial COM port (`serialport`): ENQ/ACK/DC1 block or continuous lines + EAN-13 `20–29` labels | Live weight reading at till + pre-weighed barcode labels |
| **Thermal Printer** | `src/devices/thermal-printer.ts` | ESC/POS over LAN TCP (`:9100`), text is drawn by the screen and sent as a picture | Customer slip, shelf price tags, cash drawer |
| **Label Printer** | `src/devices/label-printer.ts` | Любой принтер, установленный в Windows (USB/LAN), печатает драйвер | Ценники и этикетки со штрихкодом, 58×40 … 30×20 мм |
| **ՀԴՄ Fiscal Printer** | `src/devices/hdm-client.ts` | Local LAN TCP, `3DES/ECB/PKCS7`, Ops `4/6/9/10/11` | Armenia 2027 itemized fiscal receipts, returns, X/Z reports |
| **Bank POS Terminal** | `HdmTerminalConfig.useExtPOS` | Built-in ՀԴՄ (`useExtPOS: false`) or External Bank POS (`useExtPOS: true`) | Cashless card payments per terminal configuration |

---

## Касса в браузере (без установки .exe)

Браузер не может открыть TCP-соединение с ՀԴՄ в локальной сети магазина, поэтому чек всегда печатает MarketPro POS (.exe):

```text
Телефон / планшет / ПК (marketpro.am/app/pos)
      │ POST /api/pos {action:"sale", idempotencyKey}
      ▼
Облако: apps/cloud/src/lib/print-bridge.ts (очередь в памяти, секунды жизни)
      │ ответ на открытый запрос POST /api/bridge/next
      ▼
MarketPro POS: apps/desktop/src/main/bridge-worker.ts → executeFiscalSale() → ՀԴՄ
      │ POST /api/bridge/result          │ продажа в SQLite + outbox → /api/sync/push
      ▼                                  ▼
Браузер: GET /api/pos/job?id=…     Чек в кабинете
```

- Облако **не создаёт чеков само**: ни продажи, ни возврата, ни смены без ответа настоящего ՀԴՄ.
- Компьютер не забрал задание за 20 секунд: статус `expired`, печати точно не было, продажу можно повторить.
- Задание забрано, но ответа нет: статус `unknown`, кассир сначала проверяет ՀԴՄ и чеки.
- Один `idempotencyKey` печатается один раз: повтор возвращает уже напечатанный чек.
- Цены берутся из каталога сервера, коды ԱՏԳ и отделы из каталога кассы.
- Возврат и закрытие смены (Z-отчёт) делаются только в MarketPro POS.
- Очередь живёт в памяти одного процесса. Если облако будет работать в нескольких экземплярах, её нужно перенести в общее хранилище.

---

## Приёмка сканером и общий склад

- Приёмка есть в MarketPro POS («Товары» → «Приёмка сканером») и в кабинете (`/app/stock`). Правила списка общие: `packages/shared/src/receiving.ts`.
- Сканер распознаётся по скорости нажатий (`attachScanner`), цифры берутся по физической клавише, поэтому армянская раскладка не мешает.
- На кассе приход пишется в SQLite вместе с событием `STOCK_MOVED`; облако применяет его к филиалу один раз. Остаток кассы = остаток кабинета + ещё не отправленные продажи, возвраты и приход (`applyCatalogPull(..., { stock: true })`).
- Касса отправляет складские события только облаку, которое объявило `features: ["stock"]`; до обновления сервера они ждут и ничего не теряется.
- `STOCK_SNAPSHOT` уходит один раз после обновления со старой версии: остатки, которые накопила касса. Точки с несколькими кассами и товары, уже двигавшиеся в кабинете, он не меняет.
- Курсор сверки (`since`) всегда берётся из `serverTime`, а не из часов компьютера.

## Панель владельца платформы (`/admin`)

Панель видит только владелец MarketPro. Вход отдельный: почта из `SUPER_ADMIN_EMAILS` и пароль из `SUPER_ADMIN_PASSWORD`
(файл окружения на сервере). Новый пароль он задаёт сам на `/admin/forgot` по коду из письма (`lib/password-reset.ts`): хеш лежит в настройке
`admin-passwords`, прежние входы закрываются. Новый `SUPER_ADMIN_PASSWORD` на сервере (`nexorum marketpro-admin`) снова главный: так входят, когда почта недоступна. Проверка стоит и на странице (`app/admin/(panel)/layout.tsx`), и в каждом `api/admin/*`.

- **Продажи магазинов в панель не попадают.** `lib/admin.ts` отдаёт только подписку, владельца, кассы и число товаров,
  без чеков, выручки и ключей. Новые поля добавляются туда осознанно, а не копированием всей записи магазина.
- **Магазины:** тариф, срок, лимиты, отвязка кассы, приостановка.
- **Платежи:** оплату можно принять вручную (наличные, банк, карта, бесплатно) или подтвердить счёт магазина.
  Тариф и лимиты меняются только после оплаты; срок продлевается от остатка, а не с нуля.
- **База товаров:** файл Excel/CSV для всех магазинов (`MasterCatalogItem`, без цен) или сразу в один магазин (с ценой и остатком).
- **Тарифы:** цена и лимиты читаются сайтом из базы. Код тарифа после создания не меняется.

**Приостановка магазина** закрывает кабинет и обмен данными (`STORE_SUSPENDED`, 403). Страница подписки остаётся открытой,
касса продолжает продавать и печатать чеки ՀԴՄ, а события ждут в очереди до возобновления.

**Счета выписываются сами** (`lib/billing-auto.ts`, раз в час внутри процесса сайта). Включает владелец платформы в `/admin/settings`, когда проверил реквизиты. За 5 дней до конца срока создаётся один счёт на тариф, магазин получает письмо (счёт, последний день, льготные дни), владелец платформы сообщение в Telegram с кнопкой «Деньги пришли» (два нажатия, только его чат). Закрытие доступа через 3 дня без оплаты включается отдельно (см. ниже). Оплата любым способом продлевает срок, открывает магазин и отменяет остальные открытые счета. Какие письма ушли, хранит настройка `billing-notices`.

**Оплата переводом.** Номер счёта короткий, `MP` и 6 цифр: магазин пишет его в назначении платежа. Счёт в PDF (`lib/invoice-pdf.ts`, шрифт в `data/fonts`) скачивается в кабинете и приложен к каждому письму; после оплаты уходит письмо с оплаченным счётом. В «Платежах» владелец платформы загружает выписку банка (`lib/bank-statement.ts`): оплата засчитывается, если в одной строке совпали номер и точная сумма, остальное показывается человеку. Повторная загрузка ничего не меняет, файл не хранится.

**Почта.** Владелец платформы подключает ящик в `/admin/settings` (`lib/mailer.ts`): сайт сначала входит на почтовый сервер и только потом сохраняет пароль, зашифрованным. С этого ящика уходят коды, счета и ответы. «Письма» (`lib/mail-inbox.ts`) читают тот же ящик по IMAP (порт 993): список, текст без чужого HTML, вложения только на скачивание, ответ адресату из самого письма. Письма у нас не хранятся. Раз в пять минут сайт смотрит, нет ли новых, и пишет владельцу в Telegram; последний виденный номер лежит в настройке `mail-seen`.

**Неоплаченный магазин.** Касса узнаёт о сроке от сайта (`access` в ответе `/api/sync/pull?probe=1`, отказ `store_suspended`) и помнит последнее состояние в своей базе. За 5 дней показывает предупреждение с номером счёта. После закрытия дорабатывает открытую смену, но не дольше суток, новую не открывает (`ACCESS_CLOSED` в `openShift` и `executeFiscalSale`). Z-отчёт, товары и чеки остаются доступны, неотправленные продажи уйдут после оплаты. Без интернета касса ничего не закрывает: оплату видит только сайт.

**Цены и акция** считает одна формула `quote()` (`lib/offer.ts`): сайт, кабинет, счёт и приём оплаты в админке берут её же. Месяц стоит цену тарифа плюс цену каждой кассы сверх него (`TariffPlan.extraTillAmd`, 0: добавить нельзя). Год стоит `yearMonths` месяцев из 12, а пока идёт акция, цену 12 месяцев со скидкой, округлённую вниз. Условия лежат в настройке `year-offer` и меняются в `/admin/plans`; акция сама заканчивается в конце последнего дня по Еревану. Счёт по акции можно оплатить ещё 3 дня (`Invoice.validUntil`), потом он считается отменённым. Месяц это 30 дней, год 365. Купленные кассы хранит `Subscription.extraTills`. Выбрать тариф меньше, чем уже подключено касс или филиалов, нельзя.

**Повышение цены** (`lib/price-change.ts`) сначала только объявляется: действовать оно начинает в полночь по Еревану не раньше чем через 14 дней. Магазины, для которых месяц станет дороже, сразу видят это в кабинете и получают одно письмо (`lib/price-notices.ts`); до этого дня счета выписываются по прежней цене. Снижение действует сразу. Объявленное повышение можно отменить в `/admin/plans`.

**Кто получает установщик.** Кнопка есть только в кабинете (`/api/download/windows`). Лента обновлений `/api/desktop/updates/*` отдаёт файлы своим (`lib/program-access.ts`): касса показывает ключ магазина, программа бухгалтера свой вход, кабинет cookie; приостановленному магазину обновления тоже приходят. Программы до 0.1.73 ключа не шлют: их узнаём по адресу, с которого касса этого же магазина подтвердила себя за последние 10 минут (`lib/program-address.ts`), браузер так ничего не скачает. Когда таких программ не останется, этот файл можно удалить. Телефон качает APK браузером по ссылке на 15 минут. На GitHub установщики не публикуются, пакеты для магазинов приложений лежат там черновиками.

**Скидки в чеке** считает одна функция `applyDiscounts()` (`packages/shared/src/discounts.ts`) для кассы, сайта и проверки на сервере. Порядок: скидка, которую поставил человек; акция (из нескольких самая большая); карта или код покупателя. На товар по акции карта не действует, даже если она больше. Оптовая цена и акция не складываются: берётся то, что дешевле. На табак скидки нет. Кассир сам скидку не ставит (`Store.cashierDiscountMax`, по умолчанию 0), разрешить ему может владелец. Код покупателя не может совпасть с кодом или штрихкодом товара; новый код из шести цифр: коды товаров короче, штрихкоды длиннее.

**Новогодний вид** главной (`lib/new-year.ts`, `NewYearHero`) включается сам 20 декабря, в полночь 1 января меняет поздравление и убирается после 13 января. Выключатель в `/admin/settings`, картинки в `public/holiday`.

**Idram для подписки** включается только при своих ключах: их вводят в `/admin/settings` (хранятся зашифрованными, `lib/secret-box.ts`) или в файле сервера (`IDRAM_REC_ACCOUNT`, `IDRAM_SECRET_KEY`). Без них кнопки нет, а callback отклоняется. Доступ открывает только подписанный callback; адрес возврата `/api/billing/idram/return` лишь переводит человека в кабинет.

**Чтение из базы.** Каждая операция называет в `DbScope` (`lib/db-scope.ts`) свой магазин и нужные строки: `readDb({ store, products: { ids } })`.
Читать базу целиком в коде сайта нельзя, это проверяет тест `db-scope.test.ts`; обращение к таблице, которую операция не запросила, бросает ошибку.
Блокировка записи своя у каждой организации, поэтому магазины не ждут друг друга. Тесты сайта идут в CI дважды: в памяти и на Postgres.

Нагрузка на двух ядрах (300 магазинов по 2 000 товаров, 300 000 чеков): 300 касс с чеком раз в 20 секунд и 60 открытых кабинетов занимают
около половины ядра и 350 МБ памяти, продажа принимается за 60 мс. При перегрузке ответы замедляются, но чеки не теряются: касса повторит отправку,
а повтор не создаёт второго чека.

**Запись в базу.** `mutatePrismaDatabase` сравнивает строки до и после изменения и пишет только изменённые. Общая база товаров
кэшируется в процессе и перечитывается, когда меняется; касса скачивает её заново только при новом `catalogVersion`.

## Кто что видит

Права заданы один раз в `packages/shared/src/rbac.ts`, меню сайта и программы строится из них же.

| Роль | Программа на кассе | Сайт |
| --- | --- | --- |
| Кассир | только касса, без меню | только касса |
| Кладовщик / оператор | товары и приёмка | товары и склад |
| Менеджер | всё | всё, кроме себестоимости и подписки |
| Владелец | всё | всё |

- Кассир открывает смену прямо на кассе. Возврат, X/Z-отчёт, внесение и выдача денег требуют `pos_return` или `shift_admin`:
  для них владелец или менеджер входит на той же кассе своим PIN.
- Проверка стоит в каждом API и IPC-обработчике, а не только в меню. Пароль и PIN аппарата ՀԴՄ уходят на экран только с `shift_admin`.
- Роль в сессии записана на момент входа, поэтому её сверяют со свежим списком сотрудников (`lib/staff-access.ts` на сайте,
  `activeUser()` в программе): новая роль и закрытый доступ действуют без повторного входа.
- Менеджер не может менять владельца и других менеджеров.

## Экран кассы

Касса в программе и на сайте имеет одну разметку, размеры и значки (`packages/shared/src/icons.ts`). Шрифт лежит внутри программы
(`renderer/fonts.css`): без интернета и без армянского жирного начертания в Segoe UI вид не меняется.
Строка состояния ՀԴՄ (`shared/hdm-status.ts`) не обращается к аппарату: «подключится при чеке» означает, что с аппаратом просто давно не говорили.

## Цвета, меню и тексты

- **Палитра одна** для сайта и программы: `packages/shared/theme.css`. Тему задаёт `data-theme` на `<html>`. В стилях компонентов
  своих цветов нет, только переменные, иначе светлая тема сломается.
- Выбор темы и свёрнутого меню: на сайте в cookie (`mp_theme`, `mp_menu`, сервер сразу отдаёт нужный вид), в программе в `localStorage`.
- **Документы** (`lib/legal-copy.ts`) берут контакты, реквизиты и тарифы из админки. Цены и телефоны в тексте руками не пишут.

## Настройки платформы (`/admin/settings`)

Доступны только супер-админу. Хранятся в таблице `PlatformSetting`, читаются через `lib/platform-settings.ts` (кэш в памяти процесса).

- **Контакты и реквизиты** (`lib/contacts.ts`): пустое поле на сайте не показывается. Телефона и Telegram по умолчанию нет.
  О смене реквизитов бот пишет владельцу.
- **Telegram-бот** (`lib/telegram-bot.ts`): токен зашифрован ключом от `SESSION_SECRET` и из API не возвращается. Владелец привязывает свой чат
  одноразовой ссылкой `?start=`. Входящие сообщения приходят на `/api/telegram/webhook`, подлинность проверяется секретным заголовком.
  Адресата ответа бот узнаёт по `#id` в самом конце сообщения. Ошибка Telegram не мешает регистрации и оплате.

## Резервные копии базы

**Наш сервер** запускает сайт командой `nexorum` (репозиторий AYVIA, `nexorum-server`), а не `deploy/docker-compose.yml`. Каждую ночь в 03:45
и перед каждым обновлением `nexorum marketpro-backup` складывает зашифрованную копию в `/srv/nexorum/backups-marketpro` и хранит 14 дней.
Папка видна сайту только на чтение (`BACKUP_DIR`), ключа внутри сайта нет. Возраст копии виден в `/admin/settings`, там же её скачивают.
Если новой копии нет двое суток, об этом говорит обзор админки.

```bash
nexorum marketpro-backup-key                 # ключ: хранить отдельно от копий
nexorum marketpro-restore /srv/nexorum/backups-marketpro/<файл>.dump.enc
nexorum marketpro-admin                      # новый пароль для /admin
```

**Отдельная установка** через `deploy/docker-compose.yml`: служба `backup` (`deploy/backup.sh`) делает то же раз в сутки без шифрования,
последние 14 копий; каждая проверяется чтением. Восстановление из папки `deploy` (текущие данные будут заменены):

```bash
docker compose stop marketpro-cloud
docker compose exec backup sh -c 'pg_restore --clean --if-exists -d marketpro /backups/<имя>.dump'
docker compose start marketpro-cloud
```
