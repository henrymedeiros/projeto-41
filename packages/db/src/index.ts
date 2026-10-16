import Database from "better-sqlite3";
import type {
  AssetYield,
  ManualPosition,
  ManualPositionInput,
  MovementKind,
  Operation,
  Portfolio
} from "@projeto41/contracts";

type MovementInput = {
  date: string;
  kind?: MovementKind;
  /** em BRL */
  amount: number;
  positionId?: number | null;
  notes?: string | null;
};

export type Movement = {
  id: number;
  date: string;
  kind: MovementKind;
  amount: number;
  positionId: number | null;
  notes: string | null;
  createdAt: string | null;
};

// opcionais viram NULL: o better-sqlite3 recusa parâmetro nomeado undefined
const movementRow = (entry: MovementInput) => ({
  date: entry.date,
  kind: entry.kind ?? "contribution",
  amount: entry.amount,
  positionId: entry.positionId ?? null,
  notes: entry.notes ?? null
});

export type StoredPosition = ManualPosition & { id: number };

type SnapshotInput = {
  date: string;
  totalBrl: number;
  payload: Record<string, number>;
  priceTimes?: Record<string, string>;
};

export type PriceRecord = {
  symbol: string;
  currency: "BRL" | "USD";
  price: number;
  provider: string;
  marketTime: string | null;
  fetchedAt: string;
  error: string | null;
  // Baseline diário: último preço do dia anterior e o dia (YYYY-MM-DD) a que ele se refere.
  // Gerenciado automaticamente pelo upsert e usado para calcular a variação do dia
  // (atual vs. baseline). Não deve ser preenchido pelos provedores.
  prevPrice?: number | null;
  prevDay?: string | null;
};

export type CryptoAsset = {
  symbol: string;
  slug: string;
  name: string;
};

export type AppDatabase = ReturnType<typeof createDatabase>;

export function createDatabase(path: string) {
  const raw = new Database(path);
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  migrate(raw);

  return {
    raw,
    close: () => raw.close(),
    /** Apaga todos os dados e volta ao estado de um banco novo (metas de alocação padrão). */
    resetAll: () => {
      raw.transaction(() => {
        for (const table of userTables(raw)) raw.exec(`DELETE FROM "${table}"`);
        raw.exec("DELETE FROM sqlite_sequence");
        seedDefaults(raw);
      })();
    },
    /**
     * Troca todos os dados por uma cópia dos de outro banco.
     * Copia as colunas que existem nos dois: um banco com esquema mais antigo também serve,
     * e as colunas que ele não tem ficam com o valor padrão.
     */
    mirrorFrom: (sourcePath: string) => {
      // conexão própria e só de leitura: a origem (o banco de produção) nunca é alterada
      const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
      try {
        const sourceTables = new Set(userTables(source));
        raw.transaction(() => {
          for (const table of userTables(raw)) {
            raw.exec(`DELETE FROM "${table}"`);
            if (!sourceTables.has(table)) continue;
            const sourceColumns = new Set(columnNames(source, table));
            const columns = columnNames(raw, table).filter((column) => sourceColumns.has(column));
            const list = columns.map((column) => `"${column}"`).join(", ");
            const insert = raw.prepare(
              `INSERT INTO "${table}" (${list}) VALUES (${columns.map(() => "?").join(", ")})`
            );
            for (const row of source.prepare(`SELECT ${list} FROM "${table}"`).raw().all() as unknown[][]) {
              insert.run(...row);
            }
          }
        })();
      } finally {
        source.close();
      }
    },
    transaction: <T>(callback: () => T) => raw.transaction(callback)(),
    operations: {
      list: (portfolio?: string) =>
        raw
          .prepare(
            `SELECT id, portfolio, type, asset, date, quantity, total, currency, notes
             FROM operations
             ${portfolio ? "WHERE portfolio = ?" : ""}
             ORDER BY date DESC, id DESC`
          )
          .all(...(portfolio ? [portfolio] : [])) as (Operation & { id: number })[],
      create: (operation: Operation) => {
        const result = raw
          .prepare(
            `INSERT INTO operations
             (portfolio, type, asset, date, quantity, total, currency, notes)
             VALUES (@portfolio, @type, @asset, @date, @quantity, @total, @currency, @notes)`
          )
          .run({ notes: null, ...operation });
        return Number(result.lastInsertRowid);
      },
      update: (id: number, operation: Operation) =>
        raw
          .prepare(
            `UPDATE operations SET portfolio=@portfolio, type=@type, asset=@asset,
             date=@date, quantity=@quantity, total=@total, currency=@currency, notes=@notes
             WHERE id=@id`
          )
          .run({ notes: null, ...operation, id }).changes,
      remove: (id: number) => raw.prepare("DELETE FROM operations WHERE id = ?").run(id).changes,
      clear: (portfolio?: string) =>
        raw
          .prepare(`DELETE FROM operations ${portfolio ? "WHERE portfolio = ?" : ""}`)
          .run(...(portfolio ? [portfolio] : [])).changes
    },
    // Keyed by symbol: the asset identity across operations/prices/dividends.
    // Assumes one coin per ticker; re-picking a different coin for an existing
    // symbol overwrites its slug by design.
    cryptoAssets: {
      list: () =>
        raw
          .prepare("SELECT symbol, slug, name FROM crypto_assets ORDER BY symbol")
          .all() as CryptoAsset[],
      get: (symbol: string) =>
        raw
          .prepare("SELECT symbol, slug, name FROM crypto_assets WHERE symbol = ?")
          .get(symbol) as CryptoAsset | undefined,
      upsert: (asset: CryptoAsset) =>
        raw
          .prepare(
            `INSERT INTO crypto_assets(symbol, slug, name) VALUES (@symbol, @slug, @name)
             ON CONFLICT(symbol) DO UPDATE SET slug=excluded.slug, name=excluded.name`
          )
          .run(asset)
    },
    positions: {
      list: () =>
        raw
          .prepare(
            `SELECT id, category, name, invested, current_value AS currentValue,
             currency, notes, yield_type AS yieldType, yield_rate AS yieldRate
             FROM manual_positions ORDER BY category, id`
          )
          .all() as StoredPosition[],
      get: (id: number) =>
        raw
          .prepare(
            `SELECT id, category, name, invested, current_value AS currentValue,
             currency, notes, yield_type AS yieldType, yield_rate AS yieldRate
             FROM manual_positions WHERE id=?`
          )
          .get(id) as StoredPosition | undefined,
      setValues: (id: number, values: { currentValue: number; invested: number }) =>
        raw
          .prepare("UPDATE manual_positions SET current_value=@currentValue, invested=@invested WHERE id=@id")
          .run({ ...values, id }).changes,
      upsert: (position: ManualPositionInput) => {
        // mesmos padrões do contrato: a entrada pode vir sem eles
        const values = {
          notes: null,
          invested: 0,
          currency: "BRL",
          yieldType: "none",
          yieldRate: 0,
          ...position
        };
        if (position.id) {
          raw
            .prepare(
              `UPDATE manual_positions SET category=@category, name=@name, invested=@invested,
               current_value=@currentValue, currency=@currency, notes=@notes,
               yield_type=@yieldType, yield_rate=@yieldRate WHERE id=@id`
            )
            .run(values);
          return position.id;
        }
        const result = raw
          .prepare(
            `INSERT INTO manual_positions
             (category, name, invested, current_value, currency, notes, yield_type, yield_rate)
             VALUES (@category, @name, @invested, @currentValue, @currency, @notes, @yieldType, @yieldRate)`
          )
          .run(values);
        return Number(result.lastInsertRowid);
      },
      remove: (id: number) =>
        raw.prepare("DELETE FROM manual_positions WHERE id=?").run(id).changes,
      countByCategory: (category: string) =>
        (
          raw.prepare("SELECT COUNT(*) AS count FROM manual_positions WHERE category=?").get(category) as {
            count: number;
          }
        ).count
    },
    dividends: {
      list: () =>
        raw.prepare("SELECT asset, amount FROM dividends ORDER BY asset").all() as {
          asset: string;
          amount: number;
        }[],
      set: (asset: string, amount: number) =>
        raw
          .prepare(
            `INSERT INTO dividends(asset, amount) VALUES (?, ?)
             ON CONFLICT(asset) DO UPDATE SET amount=excluded.amount`
          )
          .run(asset, amount)
    },
    // Rendimento dos ativos das carteiras (staking, dividend yield), por carteira e símbolo.
    assetYields: {
      list: () =>
        raw
          .prepare("SELECT portfolio, asset, rate, period FROM asset_yields ORDER BY portfolio, asset")
          .all() as ({ portfolio: Portfolio; asset: string } & AssetYield)[],
      set: (portfolio: Portfolio, asset: string, assetYield: AssetYield) =>
        raw
          .prepare(
            `INSERT INTO asset_yields(portfolio, asset, rate, period) VALUES (?, ?, ?, ?)
             ON CONFLICT(portfolio, asset) DO UPDATE SET rate=excluded.rate, period=excluded.period`
          )
          .run(portfolio, asset, assetYield.rate, assetYield.period),
      remove: (portfolio: Portfolio, asset: string) =>
        raw.prepare("DELETE FROM asset_yields WHERE portfolio=? AND asset=?").run(portfolio, asset).changes
    },
    // Movimentações (aportes e resgates). created_at diferencia, no dia da base manual da
    // rentabilidade, o que já estava no patrimônio da base do que veio depois.
    contributions: {
      list: () =>
        raw
          .prepare(
            `SELECT id, date, kind, amount, position_id AS positionId, notes, created_at AS createdAt
             FROM contributions ORDER BY date, id`
          )
          .all() as Movement[],
      create: (entry: MovementInput & { createdAt?: string }) =>
        Number(
          raw
            .prepare(
              `INSERT INTO contributions(date, kind, amount, position_id, notes, created_at)
               VALUES (@date, @kind, @amount, @positionId, @notes, @createdAt)`
            )
            .run({ ...movementRow(entry), createdAt: entry.createdAt ?? new Date().toISOString() })
            .lastInsertRowid
        ),
      update: (id: number, entry: MovementInput) =>
        raw
          .prepare(
            `UPDATE contributions SET date=@date, kind=@kind, amount=@amount, position_id=@positionId,
             notes=@notes WHERE id=@id`
          )
          .run({ ...movementRow(entry), id }).changes,
      remove: (id: number) => raw.prepare("DELETE FROM contributions WHERE id=?").run(id).changes
    },
    prices: {
      list: () =>
        raw
          .prepare(
            `SELECT symbol, currency, price, provider, market_time AS marketTime,
             fetched_at AS fetchedAt, error,
             prev_price AS prevPrice, prev_day AS prevDay FROM prices ORDER BY symbol`
          )
          .all() as PriceRecord[],
      get: (symbol: string) =>
        raw
          .prepare(
            `SELECT symbol, currency, price, provider, market_time AS marketTime,
             fetched_at AS fetchedAt, error,
             prev_price AS prevPrice, prev_day AS prevDay FROM prices WHERE symbol=?`
          )
          .get(symbol) as PriceRecord | undefined,
      upsert: (price: PriceRecord) =>
        raw
          .prepare(
            // prev_price/prev_day = "fechamento" do dia anterior: quando chega um preço de
            // um dia mais novo que o último gravado, o preço antigo vira a referência do dia.
            `INSERT INTO prices(symbol, currency, price, provider, market_time, fetched_at, error,
               prev_price, prev_day)
             VALUES (@symbol,@currency,@price,@provider,@marketTime,@fetchedAt,@error,
               @price,@day)
             ON CONFLICT(symbol) DO UPDATE SET currency=excluded.currency, price=excluded.price,
             provider=excluded.provider, market_time=excluded.market_time,
             fetched_at=excluded.fetched_at, error=excluded.error,
             prev_price = CASE WHEN substr(prices.fetched_at, 1, 10) < @day
               THEN prices.price ELSE prices.prev_price END,
             prev_day = CASE WHEN substr(prices.fetched_at, 1, 10) < @day
               THEN substr(prices.fetched_at, 1, 10) ELSE prices.prev_day END`
          )
          .run({
            symbol: price.symbol,
            currency: price.currency,
            price: price.price,
            provider: price.provider,
            marketTime: price.marketTime,
            fetchedAt: price.fetchedAt,
            error: price.error,
            day: price.fetchedAt.slice(0, 10)
          }),
      markError: (symbol: string, error: string, fetchedAt: string) =>
        raw
          .prepare("UPDATE prices SET error=?, fetched_at=? WHERE symbol=?")
          .run(error, fetchedAt, symbol)
    },
    targets: {
      // label só existe nas categorias customizadas; as padrão têm nome fixo no frontend
      list: () =>
        raw.prepare("SELECT category, weight, label FROM allocation_targets ORDER BY category").all() as {
          category: string;
          weight: number;
          label: string | null;
        }[],
      set: (category: string, weight: number) =>
        raw
          .prepare(
            `INSERT INTO allocation_targets(category, weight) VALUES (?,?)
             ON CONFLICT(category) DO UPDATE SET weight=excluded.weight`
          )
          .run(category, weight),
      create: (category: string, label: string) =>
        raw.prepare("INSERT INTO allocation_targets(category, weight, label) VALUES (?, 0, ?)").run(category, label),
      remove: (category: string) =>
        raw.prepare("DELETE FROM allocation_targets WHERE category=?").run(category).changes
    },
    settings: {
      get: (key: string) =>
        (
          raw.prepare("SELECT value FROM settings WHERE key=?").get(key) as
            | { value: string }
            | undefined
        )?.value,
      set: (key: string, value: string) =>
        raw
          .prepare(
            `INSERT INTO settings(key,value) VALUES (?,?)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value`
          )
          .run(key, value),
      remove: (key: string) => raw.prepare("DELETE FROM settings WHERE key=?").run(key).changes
    },
    snapshots: {
      list: () =>
        (
          raw
            .prepare(
              `SELECT date, total_brl AS totalBrl, payload, price_times AS priceTimes
               FROM snapshots ORDER BY date`
            )
            .all() as {
            date: string;
            totalBrl: number;
            payload: string;
            priceTimes: string;
          }[]
        ).map((row) => ({
          ...row,
          payload: JSON.parse(row.payload),
          priceTimes: JSON.parse(row.priceTimes)
        })),
      upsert: (snapshot: SnapshotInput) =>
        raw
          .prepare(
            `INSERT INTO snapshots(date,total_brl,payload,price_times)
             VALUES (@date,@totalBrl,@payload,@priceTimes)
             ON CONFLICT(date) DO UPDATE SET total_brl=excluded.total_brl,
             payload=excluded.payload, price_times=excluded.price_times`
          )
          .run({
            ...snapshot,
            payload: JSON.stringify(snapshot.payload),
            priceTimes: JSON.stringify(snapshot.priceTimes ?? {})
          })
    }
  };
}

function migrate(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS operations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      portfolio TEXT NOT NULL CHECK(portfolio IN ('crypto','b3')),
      type TEXT NOT NULL CHECK(type IN ('buy','sell')),
      asset TEXT NOT NULL,
      date TEXT NOT NULL,
      quantity REAL NOT NULL CHECK(quantity > 0),
      total REAL NOT NULL CHECK(total >= 0),
      currency TEXT NOT NULL CHECK(currency IN ('BRL','USD')),
      notes TEXT
    );
    CREATE TABLE IF NOT EXISTS crypto_assets (
      symbol TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS manual_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      invested REAL NOT NULL DEFAULT 0,
      current_value REAL NOT NULL,
      currency TEXT NOT NULL CHECK(currency IN ('BRL','USD')),
      notes TEXT,
      yield_type TEXT NOT NULL DEFAULT 'none',
      yield_rate REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS dividends (
      asset TEXT PRIMARY KEY,
      amount REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS asset_yields (
      portfolio TEXT NOT NULL CHECK(portfolio IN ('crypto','b3')),
      asset TEXT NOT NULL,
      rate REAL NOT NULL CHECK(rate > 0),
      period TEXT NOT NULL CHECK(period IN ('year','month')),
      PRIMARY KEY (portfolio, asset)
    );
    CREATE TABLE IF NOT EXISTS contributions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      notes TEXT
    );
    CREATE TABLE IF NOT EXISTS prices (
      symbol TEXT PRIMARY KEY,
      currency TEXT NOT NULL,
      price REAL NOT NULL,
      provider TEXT NOT NULL,
      market_time TEXT,
      fetched_at TEXT NOT NULL,
      error TEXT,
      prev_price REAL,
      prev_day TEXT
    );
    CREATE TABLE IF NOT EXISTS allocation_targets (
      category TEXT PRIMARY KEY,
      weight REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snapshots (
      date TEXT PRIMARY KEY,
      total_brl REAL NOT NULL,
      payload TEXT NOT NULL,
      price_times TEXT NOT NULL DEFAULT '{}'
    );
  `);

  // Colunas adicionadas após o release inicial: garantem upgrade de bancos existentes.
  ensureColumn(db, "prices", "prev_price", "REAL");
  ensureColumn(db, "prices", "prev_day", "TEXT");
  ensureColumn(db, "allocation_targets", "label", "TEXT");
  // Rendimento das posições: as que já existiam em Real e Reserva começam em 100% do CDI.
  const addedYield = ensureColumn(db, "manual_positions", "yield_type", "TEXT NOT NULL DEFAULT 'none'");
  ensureColumn(db, "manual_positions", "yield_rate", "REAL NOT NULL DEFAULT 0");
  if (addedYield) {
    db.exec("UPDATE manual_positions SET yield_type='cdi', yield_rate=1 WHERE category IN ('cash','reserve')");
  }
  // A instituição saiu das posições: a que só tinha instituição fica com ela como nome.
  if (hasColumn(db, "manual_positions", "institution")) {
    db.exec(`UPDATE manual_positions SET name=TRIM(institution)
             WHERE TRIM(name)='' AND TRIM(COALESCE(institution, ''))<>''`);
    db.exec("ALTER TABLE manual_positions DROP COLUMN institution");
  }
  // Aportes viraram movimentações: os que já existiam são aportes, sem posição.
  ensureColumn(db, "contributions", "kind", "TEXT NOT NULL DEFAULT 'contribution'");
  ensureColumn(db, "contributions", "position_id", "INTEGER");
  ensureColumn(db, "contributions", "created_at", "TEXT");

  seedDefaults(db);
}

/** Metas de alocação padrão de um banco novo (só quando não há nenhuma). */
function seedDefaults(db: Database.Database) {
  const targetCount = db
    .prepare("SELECT COUNT(*) AS count FROM allocation_targets")
    .get() as { count: number };
  if (targetCount.count === 0) {
    db.exec(`
      INSERT INTO allocation_targets(category, weight) VALUES
        ('bitcoin', 0.25),
        ('shitcoins', 0.05),
        ('dolar', 0.10),
        ('caixa_br', 0.10),
        ('bolsa_brasil', 0.25),
        ('renda_fixa', 0.15),
        ('acoes_globais', 0.10);
    `);
  }
}

function userTables(db: Database.Database) {
  return (
    db.prepare("SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as {
      name: string;
    }[]
  ).map((row) => row.name);
}

function columnNames(db: Database.Database, table: string) {
  return (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((row) => row.name);
}

function hasColumn(db: Database.Database, table: string, column: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.some((entry) => entry.name === column);
}

function ensureColumn(db: Database.Database, table: string, column: string, type: string) {
  if (hasColumn(db, table, column)) return false;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  return true;
}
