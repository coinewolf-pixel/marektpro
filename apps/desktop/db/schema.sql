-- MarketPro Desktop Local SQLite Schema (WAL mode, offline-first source of truth)
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL,
  name_hy TEXT NOT NULL,
  name_ru TEXT NOT NULL,
  adg_code TEXT NOT NULL,           -- Validated 4-digit ԱՏԳ ԱԱ or NN.NN ԱԴԳՏ
  dep INTEGER NOT NULL DEFAULT 1,   -- ՀԴՄ tax department
  unit TEXT NOT NULL DEFAULT 'հատ',
  sale_price_amd INTEGER NOT NULL,
  cost_price_amd INTEGER,           -- Hidden from roles without cost_view
  stock_qty REAL NOT NULL DEFAULT 0,
  min_stock_qty REAL NOT NULL DEFAULT 0, -- ниже этого остатка товар считается заканчивающимся
  weight_plu TEXT,                  -- 5-digit PLU for EAN-13 prefix 20-29 scales
  till_code TEXT,                   -- короткий код на кассе; NULL: ещё не знаем, пусто: код не нужен
  brand TEXT NOT NULL DEFAULT '',   -- фирма или марка
  is_active INTEGER NOT NULL DEFAULT 1,
  is_quick_tile INTEGER NOT NULL DEFAULT 0, -- POS bottom quick-access tile
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_barcodes (
  barcode TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_product_barcodes_product_id ON product_barcodes(product_id);

CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY,
  cashier_id TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  opening_cash_amd INTEGER NOT NULL DEFAULT 0,
  closing_cash_amd INTEGER,
  z_report_fiscal TEXT,
  status TEXT NOT NULL DEFAULT 'open' -- open | closed
);

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  type TEXT NOT NULL,               -- sale | return | advance | advance_return
  original_receipt_id TEXT REFERENCES receipts(id),
  total_amd INTEGER NOT NULL,
  cash_amd INTEGER NOT NULL DEFAULT 0,
  card_amd INTEGER NOT NULL DEFAULT 0,
  use_ext_pos INTEGER NOT NULL DEFAULT 0,
  hdm_crn TEXT,
  hdm_rseq INTEGER,
  hdm_fiscal TEXT,
  created_at TEXT NOT NULL,
  prepaid_amd REAL NOT NULL DEFAULT 0, -- закрыто авансом: деньги взяли раньше, чеком «Կանխավճար»
  order_id TEXT,
  credit_amd REAL NOT NULL DEFAULT 0,  -- отпущено в долг: заплатят позже, чеком «Կանխավճար»
  customer_id TEXT
);

CREATE TABLE IF NOT EXISTS receipt_items (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  rpid INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  adg_code TEXT NOT NULL,
  dep INTEGER NOT NULL,
  unit TEXT NOT NULL,
  qty REAL NOT NULL,
  unit_price_amd INTEGER NOT NULL,
  discount_amd INTEGER NOT NULL DEFAULT 0,
  line_total_amd INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_ops (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  is_cash_in INTEGER NOT NULL,      -- 1 = cash in, 0 = cash out
  amount_amd INTEGER NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS held_queues (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  cashier_id TEXT NOT NULL,
  items_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox_events (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | syncing | synced | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON outbox_events(status, created_at);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name_hy TEXT NOT NULL,
  name_ru TEXT NOT NULL,
  role TEXT NOT NULL,               -- cashier | warehouse | manager | owner
  pin TEXT NOT NULL DEFAULT '',
  pin_hash TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS classifiers (
  code TEXT PRIMARY KEY,
  kind TEXT NOT NULL,               -- goods | service
  name_hy TEXT NOT NULL,
  name_ru TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS master_catalog (
  id TEXT PRIMARY KEY,
  barcode TEXT,
  name_hy TEXT NOT NULL,
  name_ru TEXT NOT NULL,
  unit TEXT NOT NULL,
  atg_code TEXT NOT NULL,
  category_hy TEXT NOT NULL DEFAULT '',
  category_ru TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT 'grocery',
  default_quick_tile INTEGER NOT NULL DEFAULT 0,
  brand TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_master_catalog_barcode ON master_catalog(barcode);

-- Касса работает годами: без этих индексов журнал чеков и итоги смены перебирали бы все строки.
CREATE INDEX IF NOT EXISTS idx_receipt_items_receipt ON receipt_items(receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipts_shift ON receipts(shift_id);
CREATE INDEX IF NOT EXISTS idx_receipts_created ON receipts(created_at);
CREATE INDEX IF NOT EXISTS idx_receipts_original ON receipts(original_receipt_id);
CREATE INDEX IF NOT EXISTS idx_cash_ops_shift ON cash_ops(shift_id);

-- Коды маркировки E-Mark проданных единиц: один код продаётся один раз, а возврат находит чек по коду с пачки.
CREATE TABLE IF NOT EXISTS emarks (
  code TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL REFERENCES receipts(id),
  rpid INTEGER NOT NULL,
  sold_at TEXT NOT NULL,
  returned_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_emarks_product ON emarks(product_id);
CREATE INDEX IF NOT EXISTS idx_emarks_receipt ON emarks(receipt_id);

-- Чек отправлен на ՀԴՄ, а ответа ещё нет. Строка появляется до печати и уходит вместе с записью чека,
-- поэтому обрыв связи или выключение компьютера не теряют продажу.
CREATE TABLE IF NOT EXISTS fiscal_pending (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,               -- sale | return | advance | advance_return
  status TEXT NOT NULL,             -- sending | unconfirmed
  total_amd REAL NOT NULL,
  crn TEXT NOT NULL DEFAULT '',
  after_rseq INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Журнал ошибок для владельца. Одинаковые подряд складываются в одну строку со счётчиком.
CREATE TABLE IF NOT EXISTS problems (
  id TEXT PRIMARY KEY,
  area TEXT NOT NULL,
  message TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT '',
  amount_amd REAL,
  times INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_problems_last ON problems(last_at);

-- Приходы по накладным, принятые на этой кассе.
CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  supplier TEXT NOT NULL DEFAULT '',
  number TEXT NOT NULL DEFAULT '',
  invoice_date TEXT,
  total_amd REAL NOT NULL,
  lines_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliveries_created ON deliveries(created_at);

-- Поставщики, которых касса подсказывает при приёмке.
CREATE TABLE IF NOT EXISTS suppliers (
  name TEXT PRIMARY KEY
);
