import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type AppDatabase } from "./index.js";

let db: AppDatabase | undefined;
let temporaryDirectory: string | undefined;

afterEach(() => {
  db?.close();
  db = undefined;
  if (temporaryDirectory) {
    rmSync(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = undefined;
  }
});

describe("database", () => {
  it("creates generic allocation targets for a new database", () => {
    db = createDatabase(":memory:");

    const targets = db.targets.list();

    expect(targets.map((target) => target.category)).toEqual([
      "acoes_globais",
      "bitcoin",
      "bolsa_brasil",
      "caixa_br",
      "dolar",
      "renda_fixa",
      "shitcoins"
    ]);
    expect(targets.reduce((sum, target) => sum + target.weight, 0)).toBeCloseTo(1);
  });

  it("does not add defaults to an existing custom allocation", () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "projeto41-db-"));
    const databasePath = join(temporaryDirectory, "portfolio.sqlite");
    db = createDatabase(databasePath);
    db.raw.exec("DELETE FROM allocation_targets");
    db.targets.set("custom", 1);
    db.close();

    db = createDatabase(databasePath);

    expect(db.targets.list()).toEqual([{ category: "custom", weight: 1, label: null }]);
  });

  it("keeps custom allocation categories with their label and counts positions in them", () => {
    db = createDatabase(":memory:");
    db.targets.create("custom_imoveis", "Imóveis");
    db.targets.set("custom_imoveis", 0.2);
    db.positions.upsert({ category: "custom_imoveis", name: "Apto", invested: 0, currentValue: 300_000, currency: "BRL" });

    expect(db.targets.list().find((target) => target.category === "custom_imoveis")).toEqual({
      category: "custom_imoveis",
      weight: 0.2,
      label: "Imóveis"
    });
    expect(db.positions.countByCategory("custom_imoveis")).toBe(1);
    expect(db.positions.countByCategory("cash")).toBe(0);

    db.targets.remove("custom_imoveis");
    expect(db.targets.list().some((target) => target.category === "custom_imoveis")).toBe(false);
  });

  it("remembers the CoinGecko slug for a crypto symbol", () => {
    db = createDatabase(":memory:");
    db.cryptoAssets.upsert({ symbol: "AVAX", slug: "avalanche-2", name: "Avalanche" });

    expect(db.cryptoAssets.get("AVAX")).toEqual({
      symbol: "AVAX",
      slug: "avalanche-2",
      name: "Avalanche"
    });

    db.cryptoAssets.upsert({ symbol: "AVAX", slug: "avalanche", name: "Avalanche Renamed" });
    expect(db.cryptoAssets.get("AVAX")?.slug).toBe("avalanche");
  });

  it("names a position by its institution and drops the column when upgrading", () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "projeto41-db-"));
    const databasePath = join(temporaryDirectory, "portfolio.sqlite");
    db = createDatabase(databasePath);
    db.raw.exec("ALTER TABLE manual_positions ADD COLUMN institution TEXT");
    db.raw.exec(`INSERT INTO manual_positions (category, name, current_value, currency, institution) VALUES
      ('cash', 'Conta', 10, 'BRL', 'Nubank'), ('dollar', '', 5, 'USD', ' Metamask '), ('dollar', 'Reserva USD', 5, 'USD', NULL)`);
    db.close();

    db = createDatabase(databasePath);

    expect(db.positions.list().map((position) => position.name)).toEqual(["Conta", "Metamask", "Reserva USD"]);
    const columns = db.raw.prepare("PRAGMA table_info(manual_positions)").all() as { name: string }[];
    expect(columns.map((column) => column.name)).not.toContain("institution");
  });

  it("stores the yield of a position", () => {
    db = createDatabase(":memory:");
    const id = db.positions.upsert({
      category: "fixed_income",
      name: "CDB",
      invested: 1000,
      currentValue: 1100,
      currency: "BRL",
      yieldType: "fixed",
      yieldRate: 0.12
    });

    expect(db.positions.list()).toMatchObject([{ id, yieldType: "fixed", yieldRate: 0.12 }]);
  });

  it("stores the yield of an asset per portfolio and forgets it on removal", () => {
    db = createDatabase(":memory:");
    db.assetYields.set("b3", "ITSA4", { rate: 0.08, period: "year" });
    db.assetYields.set("crypto", "ITSA4", { rate: 0.01, period: "month" });
    db.assetYields.set("b3", "ITSA4", { rate: 0.09, period: "year" });

    expect(db.assetYields.list()).toEqual([
      { portfolio: "b3", asset: "ITSA4", rate: 0.09, period: "year" },
      { portfolio: "crypto", asset: "ITSA4", rate: 0.01, period: "month" }
    ]);

    db.assetYields.remove("crypto", "ITSA4");
    expect(db.assetYields.list()).toEqual([{ portfolio: "b3", asset: "ITSA4", rate: 0.09, period: "year" }]);
  });

  it("gives existing Real and reserve positions 100% of the CDI when the yield columns arrive", () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "projeto41-db-"));
    const databasePath = join(temporaryDirectory, "portfolio.sqlite");
    db = createDatabase(databasePath);
    db.raw.exec("ALTER TABLE manual_positions DROP COLUMN yield_type; ALTER TABLE manual_positions DROP COLUMN yield_rate;");
    db.raw.exec(`INSERT INTO manual_positions (category, name, invested, current_value, currency) VALUES
      ('cash', 'Conta', 0, 100, 'BRL'), ('reserve', 'Caixinha', 0, 200, 'BRL'), ('dollar', 'Wise', 0, 50, 'USD')`);
    db.close();

    db = createDatabase(databasePath);

    expect(db.positions.list().map((position) => [position.name, position.yieldType, position.yieldRate])).toEqual([
      ["Conta", "cdi", 1],
      ["Wise", "none", 0],
      ["Caixinha", "cdi", 1]
    ]);
  });

  it("keeps existing contributions as contributions without position when movements arrive", () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "projeto41-db-"));
    const databasePath = join(temporaryDirectory, "portfolio.sqlite");
    db = createDatabase(databasePath);
    db.raw.exec(`DROP TABLE contributions;
      CREATE TABLE contributions (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, amount REAL NOT NULL, notes TEXT);
      INSERT INTO contributions (date, amount, notes) VALUES ('2026-02-01', 500, 'Salário');`);
    db.close();

    db = createDatabase(databasePath);
    db.contributions.create({ date: "2026-03-01", kind: "withdrawal", amount: 100, positionId: 7, createdAt: "2026-03-01T10:00:00.000Z" });

    expect(db.contributions.list()).toEqual([
      { id: 1, date: "2026-02-01", kind: "contribution", amount: 500, positionId: null, notes: "Salário", createdAt: null },
      { id: 2, date: "2026-03-01", kind: "withdrawal", amount: 100, positionId: 7, notes: null, createdAt: "2026-03-01T10:00:00.000Z" }
    ]);
  });

  it("stores operations and enforces one snapshot per date", () => {
    db = createDatabase(":memory:");
    db.operations.create({
      portfolio: "crypto",
      type: "buy",
      asset: "BTC",
      date: "2026-06-09",
      quantity: 0.01,
      total: 650,
      currency: "USD"
    });

    expect(db.operations.list()).toHaveLength(1);

    db.snapshots.upsert({
      date: "2026-06-09",
      totalBrl: 100,
      payload: { BTC: 100 }
    });
    db.snapshots.upsert({
      date: "2026-06-09",
      totalBrl: 110,
      payload: { BTC: 110 }
    });

    expect(db.snapshots.list()).toHaveLength(1);
    expect(db.snapshots.list()[0]?.totalBrl).toBe(110);
  });

  it("rolls the daily price baseline only when a new day arrives", () => {
    db = createDatabase(":memory:");
    const base = {
      symbol: "BTC",
      currency: "USD" as const,
      provider: "test",
      marketTime: null,
      error: null
    };

    // Primeiro dia: o baseline é o próprio preço (sem referência anterior).
    db.prices.upsert({ ...base, price: 100, fetchedAt: "2026-06-09T10:00:00Z" });
    let row = db.prices.get("BTC");
    expect(row?.prevPrice).toBe(100);
    expect(row?.prevDay).toBe("2026-06-09");

    // Mais cotações no mesmo dia não mudam o baseline.
    db.prices.upsert({ ...base, price: 120, fetchedAt: "2026-06-09T18:00:00Z" });
    row = db.prices.get("BTC");
    expect(row?.prevPrice).toBe(100);
    expect(row?.prevDay).toBe("2026-06-09");

    // Novo dia: o último preço do dia anterior (120) vira a referência.
    db.prices.upsert({ ...base, price: 132, fetchedAt: "2026-06-10T09:00:00Z" });
    row = db.prices.get("BTC");
    expect(row?.prevPrice).toBe(120);
    expect(row?.prevDay).toBe("2026-06-09");

    // Outra cotação ainda no dia 10 mantém a referência do dia 9.
    db.prices.upsert({ ...base, price: 140, fetchedAt: "2026-06-10T15:00:00Z" });
    row = db.prices.get("BTC");
    expect(row?.prevPrice).toBe(120);
    expect(row?.prevDay).toBe("2026-06-09");
  });
});

describe("test database tools", () => {
  let source: AppDatabase | undefined;
  afterEach(() => {
    source?.close();
    source = undefined;
  });

  it("wipes every table and restores the defaults of a new database", () => {
    db = createDatabase(":memory:");
    db.positions.upsert({ category: "cash", name: "Conta", currentValue: 100, currency: "BRL" });
    db.contributions.create({ date: "2026-10-01", amount: 50 });
    db.settings.set("askReasons", "false");
    db.targets.set("bitcoin", 0.9);

    db.resetAll();

    expect(db.positions.list()).toEqual([]);
    expect(db.contributions.list()).toEqual([]);
    expect(db.settings.get("askReasons")).toBeUndefined();
    expect(db.targets.list().find((target) => target.category === "bitcoin")?.weight).toBe(0.25);
    expect(db.positions.upsert({ category: "cash", name: "Nova", currentValue: 1, currency: "BRL" })).toBe(1);
  });

  it("replaces everything with a copy of another database, even one with an older schema", () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "projeto41-db-"));
    const sourcePath = join(temporaryDirectory, "production.sqlite");
    source = createDatabase(sourcePath);
    source.positions.upsert({ category: "reserve", name: "Reserva", currentValue: 5000, currency: "BRL" });
    source.raw.exec(`DROP TABLE contributions;
      CREATE TABLE contributions (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, amount REAL NOT NULL, notes TEXT);
      INSERT INTO contributions (date, amount, notes) VALUES ('2026-02-01', 500, 'Salário');`);
    db = createDatabase(":memory:");
    db.positions.upsert({ category: "cash", name: "Só no teste", currentValue: 1, currency: "BRL" });

    db.mirrorFrom(sourcePath);

    expect(db.positions.list()).toMatchObject([{ name: "Reserva", currentValue: 5000 }]);
    expect(db.contributions.list()).toMatchObject([{ amount: 500, kind: "contribution", positionId: null }]);
    // a origem é aberta só para leitura e segue intacta
    expect(source.positions.list()).toHaveLength(1);
  });

  it("refuses a source that does not exist, keeping the data", () => {
    db = createDatabase(":memory:");
    db.positions.upsert({ category: "cash", name: "Conta", currentValue: 100, currency: "BRL" });

    expect(() => db!.mirrorFrom(join(tmpdir(), "projeto41-missing", "nope.sqlite"))).toThrow();
    expect(db.positions.list()).toHaveLength(1);
  });
});
