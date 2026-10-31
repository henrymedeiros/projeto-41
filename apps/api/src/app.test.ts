import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type AppDatabase } from "@projeto41/db";
import { buildApp } from "./app.js";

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

describe("API", () => {
  it("serves the built web app in production mode", async () => {
    db = createDatabase(":memory:");
    temporaryDirectory = mkdtempSync(join(tmpdir(), "projeto41-web-"));
    writeFileSync(join(temporaryDirectory, "index.html"), "<h1>Projeto 41</h1>");
    const app = buildApp({
      db,
      priceService: { runAll: async () => [] },
      webRoot: temporaryDirectory
    });

    const response = await app.inject({ method: "GET", url: "/" });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Projeto 41");
    await app.close();
  });

  it("creates an operation and returns the recalculated portfolio", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } as any });

    const created = await app.inject({
      method: "POST",
      url: "/api/operations",
      payload: {
        portfolio: "b3",
        type: "buy",
        asset: "PETR4",
        date: "2026-06-09",
        quantity: 10,
        total: 400,
        currency: "BRL"
      }
    });
    expect(created.statusCode).toBe(201);

    const portfolio = await app.inject({ method: "GET", url: "/api/portfolios" });
    expect(portfolio.json().b3[0]).toMatchObject({ asset: "PETR4", quantity: 10 });
    await app.close();
  });

  it("exports the snapshot history as CSV", async () => {
    db = createDatabase(":memory:");
    db.snapshots.upsert({ date: "2026-06-10", totalBrl: 1100, payload: { crypto: 700, b3: 400 } });
    db.snapshots.upsert({ date: "2026-06-09", totalBrl: 1000, payload: { crypto: 600, b3: 400 } });
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const response = await app.inject({ method: "GET", url: "/api/export/history.csv" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.headers["content-disposition"]).toContain("historico-patrimonial.csv");
    expect(response.body.split("\r\n")).toEqual([
      "date,total_brl,daily_change,crypto,b3",
      "2026-06-09,1000,0,600,400",
      "2026-06-10,1100,0.1,700,400"
    ]);
    await app.close();
  });

  it("exports crypto operations as CSV", async () => {
    db = createDatabase(":memory:");
    db.operations.create({
      portfolio: "crypto",
      type: "buy",
      asset: "BTC",
      date: "2026-06-09",
      quantity: 0.5,
      total: 32500,
      currency: "USD"
    });
    db.operations.create({
      portfolio: "b3",
      type: "buy",
      asset: "PETR4",
      date: "2026-06-09",
      quantity: 10,
      total: 400,
      currency: "BRL"
    });
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const response = await app.inject({ method: "GET", url: "/api/export/operations.csv" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.body.split("\r\n")).toEqual([
      "asset,date,type,quantity,amount,unit_price,currency",
      "BTC,2026-06-09,buy,0.5,32500,65000,USD"
    ]);
    await app.close();
  });

  it("imports crypto operations from CSV in the export format", async () => {
    db = createDatabase(":memory:");
    const fetched: string[] = [];
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        ensureCryptoPrice: async (symbol: string) => {
          fetched.push(symbol);
          return true;
        }
      }
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/import/operations.csv",
      headers: { "content-type": "text/csv" },
      payload: [
        "asset,date,type,quantity,amount,unit_price,currency",
        "BTC,2026-06-09,buy,0.5,32500,65000,USD",
        "eth,2026-06-10,sell,2,7000,3500,USD"
      ].join("\r\n")
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().imported).toBe(2);
    expect(fetched).toEqual(["BTC", "ETH"]);

    const operations = db.operations.list("crypto");
    expect(operations).toHaveLength(2);
    expect(operations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ asset: "BTC", type: "buy", quantity: 0.5, total: 32500 }),
        expect.objectContaining({ asset: "ETH", type: "sell", quantity: 2, total: 7000 })
      ])
    );
    await app.close();
  });

  it("rejects a CSV import with invalid rows without inserting anything", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const response = await app.inject({
      method: "POST",
      url: "/api/import/operations.csv",
      headers: { "content-type": "text/csv" },
      payload: "asset,date,type,quantity,amount,unit_price,currency\nBTC,2026-06-09,buy,-1,32500,65000,USD"
    });

    expect(response.statusCode).toBe(400);
    expect(db.operations.list("crypto")).toHaveLength(0);
    await app.close();
  });

  it("clears all operations of a portfolio", async () => {
    db = createDatabase(":memory:");
    db.operations.create({ portfolio: "crypto", type: "buy", asset: "BTC", date: "2026-06-09", quantity: 1, total: 65000, currency: "USD" });
    db.operations.create({ portfolio: "crypto", type: "buy", asset: "ETH", date: "2026-06-10", quantity: 2, total: 7000, currency: "USD" });
    db.operations.create({ portfolio: "b3", type: "buy", asset: "PETR4", date: "2026-06-09", quantity: 10, total: 400, currency: "BRL" });
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const response = await app.inject({ method: "DELETE", url: "/api/operations?portfolio=crypto" });

    expect(response.statusCode).toBe(200);
    expect(response.json().removed).toBe(2);
    expect(db.operations.list("crypto")).toHaveLength(0);
    expect(db.operations.list("b3")).toHaveLength(1);
    await app.close();
  });

  it("auto-fetches the price of a new crypto asset on creation", async () => {
    db = createDatabase(":memory:");
    const fetched: string[] = [];
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        ensureCryptoPrice: async (symbol: string) => {
          fetched.push(symbol);
          return true;
        }
      }
    });

    const created = await app.inject({
      method: "POST",
      url: "/api/operations",
      payload: {
        portfolio: "crypto",
        type: "buy",
        asset: "btc",
        date: "2026-06-09",
        quantity: 1,
        total: 65000,
        currency: "USD"
      }
    });

    expect(created.statusCode).toBe(201);
    expect(fetched).toEqual(["BTC"]);
    await app.close();
  });

  it("refreshes crypto prices after a crypto operation is created or edited", async () => {
    db = createDatabase(":memory:");
    const calls: string[] = [];
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        runCrypto: async () => {
          calls.push("runCrypto");
          return { provider: "crypto", updated: 1, errors: [] };
        },
        ensureCryptoPrice: async () => {
          calls.push("ensureCryptoPrice");
          return true;
        }
      }
    });
    const operation = {
      portfolio: "crypto",
      type: "buy",
      asset: "pendle",
      date: "2024-12-15",
      quantity: 70,
      total: 294,
      currency: "USD"
    };

    const created = await app.inject({ method: "POST", url: "/api/operations", payload: operation });
    const edited = await app.inject({
      method: "PUT",
      url: `/api/operations/${created.json().id}`,
      payload: { ...operation, total: 300 }
    });
    await app.inject({
      method: "POST",
      url: "/api/operations",
      payload: { ...operation, portfolio: "b3", asset: "PETR4", currency: "BRL" }
    });

    expect(created.statusCode).toBe(201);
    expect(edited.statusCode).toBe(200);
    expect(calls).toEqual(["runCrypto", "runCrypto"]);
    await app.close();
  });

  it("refreshes only the saved ticker's price after a B3 operation is created or edited", async () => {
    db = createDatabase(":memory:");
    const calls: string[] = [];
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        runCrypto: async () => {
          calls.push("runCrypto");
          return {};
        },
        refreshB3Price: async (symbol: string) => {
          calls.push(`b3:${symbol}`);
          return true;
        }
      }
    });
    const operation = {
      portfolio: "b3",
      type: "buy",
      asset: "petr4",
      date: "2026-06-09",
      quantity: 10,
      total: 400,
      currency: "BRL"
    };

    const created = await app.inject({ method: "POST", url: "/api/operations", payload: operation });
    const edited = await app.inject({
      method: "PUT",
      url: `/api/operations/${created.json().id}`,
      payload: { ...operation, asset: "VALE3" }
    });

    expect(created.statusCode).toBe(201);
    expect(edited.statusCode).toBe(200);
    expect(calls).toEqual(["b3:PETR4", "b3:VALE3"]);
    await app.close();
  });

  it("searches crypto assets through the price service", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        searchCrypto: async (query: string) => [
          { id: "bitcoin", symbol: "BTC", name: `Bitcoin (${query})`, rank: 1 }
        ]
      }
    });

    const response = await app.inject({ method: "GET", url: "/api/crypto/search?q=btc" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      { id: "bitcoin", symbol: "BTC", name: "Bitcoin (btc)", rank: 1 }
    ]);
    await app.close();
  });

  it("quotes today's crypto price without storing it", async () => {
    db = createDatabase(":memory:");
    const asked: { symbol: string; slug?: string }[] = [];
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        quoteCrypto: async (symbol: string, slug?: string) => {
          asked.push({ symbol, slug });
          return symbol === "PENDLE" ? 3.21 : null;
        }
      }
    });

    const found = await app.inject({ method: "GET", url: "/api/crypto/quote?symbol=pendle&slug=pendle" });
    const missing = await app.inject({ method: "GET", url: "/api/crypto/quote?symbol=XYZ" });

    expect(found.statusCode).toBe(200);
    expect(found.json()).toEqual({ symbol: "PENDLE", price: 3.21, currency: "USD" });
    expect(missing.statusCode).toBe(404);
    expect(asked).toEqual([
      { symbol: "PENDLE", slug: "pendle" },
      { symbol: "XYZ", slug: undefined }
    ]);
    expect(db.prices.list()).toEqual([]);
    await app.close();
  });

  it("searches B3 assets through the price service", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        searchB3: async (query: string) => [
          { symbol: "PETR4", name: `Petrobras (${query})`, price: 37.8, currency: "BRL" }
        ]
      }
    });

    const response = await app.inject({ method: "GET", url: "/api/b3/search?q=petr" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      { symbol: "PETR4", name: "Petrobras (petr)", price: 37.8, currency: "BRL" }
    ]);
    await app.close();
  });

  it("remembers the CoinGecko slug picked for a new crypto operation", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({
      db,
      priceService: { runAll: async () => [], ensureCryptoPrice: async () => true }
    });

    await app.inject({
      method: "POST",
      url: "/api/operations",
      payload: {
        portfolio: "crypto",
        type: "buy",
        asset: "avax",
        slug: "avalanche-2",
        name: "Avalanche",
        date: "2026-06-09",
        quantity: 2,
        total: 80,
        currency: "USD"
      }
    });

    expect(db.cryptoAssets.get("AVAX")).toEqual({
      symbol: "AVAX",
      slug: "avalanche-2",
      name: "Avalanche"
    });
    await app.close();
  });

  it("does not auto-fetch crypto prices for a new B3 asset", async () => {
    db = createDatabase(":memory:");
    let calls = 0;
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => [],
        ensureCryptoPrice: async () => {
          calls += 1;
          return true;
        }
      }
    });

    await app.inject({
      method: "POST",
      url: "/api/operations",
      payload: {
        portfolio: "b3",
        type: "buy",
        asset: "PETR4",
        date: "2026-06-09",
        quantity: 10,
        total: 400,
        currency: "BRL"
      }
    });

    expect(calls).toBe(0);
    await app.close();
  });

  it("returns a structured refresh failure instead of an internal error", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({
      db,
      priceService: {
        runAll: async () => {
          throw new Error("provider unavailable");
        }
      }
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/prices/refresh"
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      results: [],
      errors: ["provider unavailable"]
    });
    await app.close();
  });

  it("preserves known HTTP errors instead of masking them as internal errors", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const response = await app.inject({
      method: "POST",
      url: "/api/prices/refresh",
      headers: { "content-type": "application/json" },
      payload: ""
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).not.toBe("Erro interno");
    await app.close();
  });
});

describe("allocation categories", () => {
  const position = (category: string) => ({
    category,
    name: "Apartamento",
    invested: 0,
    currentValue: 300000,
    currency: "BRL"
  });

  it("creates a custom category with zero weight and lists it as custom", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const created = await app.inject({ method: "POST", url: "/api/allocation/categories", payload: { label: " Imóveis " } });
    const duplicate = await app.inject({ method: "POST", url: "/api/allocation/categories", payload: { label: "imoveis" } });
    const blank = await app.inject({ method: "POST", url: "/api/allocation/categories", payload: { label: "!!!" } });
    const listed = await app.inject({ method: "GET", url: "/api/allocation" });

    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ category: "custom_imoveis", weight: 0, label: "Imóveis", custom: true });
    expect(duplicate.statusCode).toBe(409);
    expect(blank.statusCode).toBe(400);
    expect(listed.json()).toContainEqual({ category: "custom_imoveis", weight: 0, label: "Imóveis", custom: true });
    expect(listed.json()).toContainEqual({ category: "bitcoin", weight: 0.25, label: null, custom: false });
    await app.close();
  });

  it("accepts positions only in custom categories that exist", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const unknown = await app.inject({ method: "POST", url: "/api/positions", payload: position("custom_imoveis") });
    await app.inject({ method: "POST", url: "/api/allocation/categories", payload: { label: "Imóveis" } });
    const known = await app.inject({ method: "POST", url: "/api/positions", payload: position("custom_imoveis") });

    expect(unknown.statusCode).toBe(400);
    expect(known.statusCode).toBe(201);
    await app.close();
  });

  it("removes a custom category only when no position uses it, and never a default one", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });
    await app.inject({ method: "POST", url: "/api/allocation/categories", payload: { label: "Imóveis" } });
    const { id } = (await app.inject({ method: "POST", url: "/api/positions", payload: position("custom_imoveis") })).json();

    const builtIn = await app.inject({ method: "DELETE", url: "/api/allocation/bitcoin" });
    const inUse = await app.inject({ method: "DELETE", url: "/api/allocation/custom_imoveis" });
    await app.inject({ method: "DELETE", url: `/api/positions/${id}` });
    const removed = await app.inject({ method: "DELETE", url: "/api/allocation/custom_imoveis" });

    expect(builtIn.statusCode).toBe(400);
    expect(inUse.statusCode).toBe(409);
    expect(removed.statusCode).toBe(200);
    expect(db.targets.list().some((target) => target.category === "custom_imoveis")).toBe(false);
    await app.close();
  });
});

describe("position yield", () => {
  it("saves and returns the yield of a position", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const created = await app.inject({
      method: "POST",
      url: "/api/positions",
      payload: {
        category: "cash",
        name: "Conta",
        invested: 0,
        currentValue: 100,
        currency: "BRL",
        yieldType: "cdi",
        yieldRate: 1.1
      }
    });
    const listed = await app.inject({ method: "GET", url: "/api/positions" });

    expect(created.statusCode).toBe(201);
    expect(listed.json()).toMatchObject([{ name: "Conta", yieldType: "cdi", yieldRate: 1.1 }]);
    await app.close();
  });
});

describe("position name", () => {
  const position = { category: "cash", currentValue: 100, currency: "BRL" };

  it("refuses a position without a name", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    const named = await app.inject({ method: "POST", url: "/api/positions", payload: { ...position, name: "Nubank" } });
    const unnamed = await app.inject({ method: "POST", url: "/api/positions", payload: { ...position, name: " " } });

    expect(named.statusCode).toBe(201);
    expect(unnamed.statusCode).toBe(400);
    expect(db.positions.list()).toMatchObject([{ name: "Nubank" }]);
    await app.close();
  });
});

describe("movements", () => {
  const priceService = { runAll: async () => [] };
  const setUsdBrl = (database: AppDatabase) =>
    database.prices.upsert({ symbol: "USDBRL", currency: "BRL", price: 5, provider: "test", marketTime: null, fetchedAt: "2026-10-01T00:00:00Z", error: null });
  const fixedIncome = { category: "fixed_income", name: "CDB", invested: 1000, currentValue: 1200, currency: "BRL" } as const;

  it("adds a contribution to its position and takes a withdrawal out, keeping the gain %", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService });
    const id = db.positions.upsert(fixedIncome);

    const contribution = await app.inject({
      method: "POST",
      url: "/api/contributions",
      payload: { date: "2026-10-01", kind: "contribution", amount: 300, positionId: id }
    });
    expect(contribution.statusCode).toBe(201);
    expect(db.positions.get(id)).toMatchObject({ currentValue: 1500, invested: 1300 });

    await app.inject({
      method: "POST",
      url: "/api/contributions",
      payload: { date: "2026-10-02", kind: "withdrawal", amount: 750, positionId: id }
    });
    expect(db.positions.get(id)).toMatchObject({ currentValue: 750, invested: 650 });
    expect(db.contributions.list()).toMatchObject([
      { kind: "contribution", amount: 300, positionId: id },
      { kind: "withdrawal", amount: 750, positionId: id }
    ]);
    await app.close();
  });

  it("converts a USD amount and refuses a withdrawal bigger than the balance", async () => {
    db = createDatabase(":memory:");
    setUsdBrl(db);
    const app = buildApp({ db, priceService });
    const wise = db.positions.upsert({ category: "dollar", name: "Wise", currentValue: 100, currency: "USD" });

    await app.inject({
      method: "POST",
      url: "/api/contributions",
      payload: { date: "2026-10-01", kind: "contribution", amount: 50, currency: "USD", positionId: wise }
    });
    const tooMuch = await app.inject({
      method: "POST",
      url: "/api/contributions",
      payload: { date: "2026-10-01", kind: "withdrawal", amount: 1000, currency: "USD", positionId: wise }
    });

    expect(db.positions.get(wise)?.currentValue).toBe(150);
    expect(db.contributions.list()).toMatchObject([{ amount: 250 }]);
    expect(tooMuch.statusCode).toBe(400);
    expect(tooMuch.json().error).toContain("maior que o saldo");
    await app.close();
  });

  it("records a position edit as a contribution or withdrawal only when told so", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService, timezone: "UTC" });
    const id = db.positions.upsert({ category: "reserve", name: "Reserva", currentValue: 35_000, currency: "BRL" });
    const edit = (currentValue: number, change?: string) =>
      app.inject({
        method: "PUT",
        url: `/api/positions/${id}`,
        payload: { category: "reserve", name: "Reserva", currentValue, currency: "BRL", change }
      });

    await edit(36_000, "return");
    await edit(18_000, "flow");
    await edit(20_000, "transfer");

    expect(db.contributions.list()).toMatchObject([
      { kind: "withdrawal", amount: 18_000, positionId: id, notes: "Atualização: Reserva" }
    ]);
    await app.close();
  });

  it("records a deleted position as a withdrawal and corrects the manual base for a missing one", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService });
    const id = db.positions.upsert({ category: "cash", name: "Conta", currentValue: 1000, currency: "BRL" });
    expect((await app.inject({ method: "POST", url: "/api/return-base" })).json()).toMatchObject({ totalBrl: 1000, manual: true });

    await app.inject({
      method: "POST",
      url: "/api/positions",
      payload: { category: "cash", name: "Esquecida", currentValue: 500, currency: "BRL", change: "base" }
    });
    await app.inject({ method: "DELETE", url: `/api/positions/${id}?change=flow` });

    expect((await app.inject({ method: "GET", url: "/api/return-base" })).json()).toMatchObject({ totalBrl: 1500 });
    expect(db.contributions.list()).toMatchObject([
      { kind: "withdrawal", amount: 1000, positionId: null, notes: "Posição excluída: Conta" }
    ]);
    // 500 de patrimônio + 1000 resgatados sobre a base de 1500: nada de perda
    expect((await app.inject({ method: "GET", url: "/api/dashboard" })).json().annualReturn).toBeCloseTo(0);
    await app.close();
  });

  it("moves the manual base along with an adjustment, without recording a movement", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService });
    const id = db.positions.upsert({ category: "cash", name: "Conta", currentValue: 1000, currency: "BRL" });
    await app.inject({ method: "POST", url: "/api/return-base" });

    await app.inject({
      method: "PUT",
      url: `/api/positions/${id}`,
      payload: { category: "cash", name: "Conta", currentValue: 1093, currency: "BRL", change: "adjust" }
    });

    expect(db.contributions.list()).toEqual([]);
    expect((await app.inject({ method: "GET", url: "/api/return-base" })).json()).toMatchObject({ totalBrl: 1093 });
    expect((await app.inject({ method: "GET", url: "/api/dashboard" })).json().annualReturn).toBeCloseTo(0);
    await app.close();
  });

  it("refuses a base for an empty portfolio and clears it back to automatic", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService });

    expect((await app.inject({ method: "POST", url: "/api/return-base" })).statusCode).toBe(400);
    db.positions.upsert({ category: "cash", name: "Conta", currentValue: 10, currency: "BRL" });
    await app.inject({ method: "POST", url: "/api/return-base" });
    await app.inject({ method: "DELETE", url: "/api/return-base" });

    expect(db.settings.get("returnBaseDate")).toBeUndefined();
    await app.close();
  });

  it("funds a buy from a position, or records it as a contribution, or as nothing for a swap", async () => {
    db = createDatabase(":memory:");
    setUsdBrl(db);
    const app = buildApp({ db, priceService });
    const reserva = db.positions.upsert({ category: "reserve", name: "Reserva", currentValue: 20_000, currency: "BRL" });
    const operation = (asset: string, type: "buy" | "sell", funding: unknown) =>
      app.inject({
        method: "POST",
        url: "/api/operations",
        payload: { portfolio: "crypto", type, asset, date: "2026-10-01", quantity: 1, total: 1000, currency: "USD", funding }
      });

    expect((await operation("BTC", "buy", { kind: "position", positionId: reserva })).statusCode).toBe(201);
    await operation("ETH", "buy", { kind: "external" });
    await operation("SOL", "sell", { kind: "swap" });
    await operation("BTC", "sell", { kind: "position", positionId: reserva });

    expect(db.positions.get(reserva)?.currentValue).toBe(20_000);
    expect(db.contributions.list()).toMatchObject([
      { date: "2026-10-01", kind: "contribution", amount: 5000, notes: "Compra de ETH" }
    ]);
    await app.close();
  });

  it("refuses a buy bigger than the funding position without saving the operation", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService });
    const conta = db.positions.upsert({ category: "cash", name: "Conta", currentValue: 100, currency: "BRL" });

    const response = await app.inject({
      method: "POST",
      url: "/api/operations",
      payload: {
        portfolio: "b3",
        type: "buy",
        asset: "PETR4",
        date: "2026-10-01",
        quantity: 10,
        total: 400,
        currency: "BRL",
        funding: { kind: "position", positionId: conta }
      }
    });

    expect(response.statusCode).toBe(400);
    expect(db.operations.list()).toEqual([]);
    await app.close();
  });
});

describe("transfers between positions", () => {
  const priceService = { runAll: async () => [] };

  it("moves money from one position to the other, converting the currency, without recording anything", async () => {
    db = createDatabase(":memory:");
    db.prices.upsert({ symbol: "USDBRL", currency: "BRL", price: 5, provider: "test", marketTime: null, fetchedAt: "2026-10-01T00:00:00Z", error: null });
    const app = buildApp({ db, priceService });
    const reserva = db.positions.upsert({ category: "reserve", name: "Reserva", currentValue: 10_000, currency: "BRL" });
    const wise = db.positions.upsert({ category: "dollar", name: "Wise", currentValue: 100, currency: "USD" });
    const totalBefore = (await app.inject({ method: "GET", url: "/api/dashboard" })).json().totalBrl;

    const response = await app.inject({
      method: "POST",
      url: "/api/positions/transfer",
      payload: { fromId: reserva, toId: wise, amount: 2500, currency: "BRL" }
    });

    expect(response.statusCode).toBe(200);
    expect(db.positions.get(reserva)?.currentValue).toBe(7500);
    expect(db.positions.get(wise)?.currentValue).toBe(600);
    expect((await app.inject({ method: "GET", url: "/api/dashboard" })).json().totalBrl).toBe(totalBefore);
    expect(db.contributions.list()).toEqual([]);
    await app.close();
  });

  it("refuses a transfer bigger than the balance or to the same position, changing nothing", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService });
    const a = db.positions.upsert({ category: "cash", name: "A", currentValue: 100, currency: "BRL" });
    const b = db.positions.upsert({ category: "cash", name: "B", currentValue: 0, currency: "BRL" });
    const transfer = (fromId: number, toId: number, amount: number) =>
      app.inject({ method: "POST", url: "/api/positions/transfer", payload: { fromId, toId, amount } });

    expect((await transfer(a, b, 500)).statusCode).toBe(400);
    expect((await transfer(a, a, 50)).statusCode).toBe(400);
    expect(db.positions.list().map((position) => position.currentValue)).toEqual([100, 0]);
    await app.close();
  });
});

describe("preferences", () => {
  it("asks the reason of changes by default and remembers the simple mode", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } });

    expect((await app.inject({ method: "GET", url: "/api/preferences" })).json()).toEqual({ askReasons: true });
    const saved = await app.inject({ method: "PUT", url: "/api/preferences", payload: { askReasons: false } });
    const invalid = await app.inject({ method: "PUT", url: "/api/preferences", payload: { askReasons: "no" } });

    expect(saved.json()).toEqual({ askReasons: false });
    expect(invalid.statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/preferences" })).json()).toEqual({ askReasons: false });
    await app.close();
  });
});

describe("test database tools", () => {
  const priceService = { runAll: async () => [] };

  it("does not exist without the test tools, nor when the test database is the production one", async () => {
    db = createDatabase(":memory:");
    const production = buildApp({ db, priceService });
    const pointingAtProduction = buildApp({
      db,
      priceService,
      testTools: { databasePath: "./data/projeto41.sqlite", productionDatabasePath: "./DATA/projeto41.sqlite" }
    });

    for (const app of [production, pointingAtProduction]) {
      expect((await app.inject({ method: "GET", url: "/api/test-tools" })).statusCode).toBe(404);
      expect((await app.inject({ method: "POST", url: "/api/test-tools/reset" })).statusCode).toBe(404);
      await app.close();
    }
  });

  it("wipes the test database and mirrors the production one", async () => {
    temporaryDirectory = mkdtempSync(join(tmpdir(), "projeto41-tools-"));
    const productionPath = join(temporaryDirectory, "projeto41.sqlite");
    const production = createDatabase(productionPath);
    production.positions.upsert({ category: "reserve", name: "Reserva", currentValue: 5000, currency: "BRL" });
    production.close();
    db = createDatabase(":memory:");
    db.positions.upsert({ category: "cash", name: "Teste", currentValue: 1, currency: "BRL" });
    const app = buildApp({
      db,
      priceService,
      testTools: { databasePath: join(temporaryDirectory, "preview.sqlite"), productionDatabasePath: productionPath }
    });

    expect((await app.inject({ method: "GET", url: "/api/test-tools" })).json()).toEqual({ canMirror: true });
    await app.inject({ method: "POST", url: "/api/test-tools/reset" });
    expect(db.positions.list()).toEqual([]);
    await app.inject({ method: "POST", url: "/api/test-tools/mirror" });
    expect(db.positions.list()).toMatchObject([{ name: "Reserva", currentValue: 5000 }]);
    await app.close();
  });

  it("can still wipe but not mirror when the production database is missing", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({
      db,
      priceService,
      testTools: { databasePath: "preview.sqlite", productionDatabasePath: join(tmpdir(), "projeto41-missing.sqlite") }
    });

    expect((await app.inject({ method: "GET", url: "/api/test-tools" })).json()).toEqual({ canMirror: false });
    expect((await app.inject({ method: "POST", url: "/api/test-tools/mirror" })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/test-tools/reset" })).statusCode).toBe(200);
    await app.close();
  });
});

describe("asset yields", () => {
  it("sets, updates and clears the yield of an asset", async () => {
    db = createDatabase(":memory:");
    db.operations.create({ portfolio: "b3", type: "buy", asset: "ITSA4", date: "2026-01-01", quantity: 1000, total: 10_000, currency: "BRL" });
    db.prices.upsert({ symbol: "ITSA4", currency: "BRL", price: 12, provider: "test", marketTime: null, fetchedAt: "2026-10-04T00:00:00Z", error: null });
    const app = buildApp({ db, priceService: { runAll: async () => [] } as any });

    const set = await app.inject({ method: "PUT", url: "/api/asset-yields/b3/itsa4", payload: { rate: 0.08, period: "year" } });
    expect(set.statusCode).toBe(200);
    const asset = (await app.inject({ method: "GET", url: "/api/portfolios" })).json().b3[0];
    expect(asset).toMatchObject({ asset: "ITSA4", yield: { rate: 0.08, period: "year" } });
    expect(asset.monthlyIncomeBrl).toBeCloseTo(80, 6);
    expect((await app.inject({ method: "GET", url: "/api/export" })).json().assetYields).toEqual([
      { portfolio: "b3", asset: "ITSA4", rate: 0.08, period: "year" }
    ]);

    await app.inject({ method: "PUT", url: "/api/asset-yields/b3/ITSA4", payload: { rate: 0, period: "year" } });
    expect(db.assetYields.list()).toEqual([]);
    await app.close();
  });

  it("refuses an unknown portfolio or a negative rate", async () => {
    db = createDatabase(":memory:");
    const app = buildApp({ db, priceService: { runAll: async () => [] } as any });

    const badPortfolio = await app.inject({ method: "PUT", url: "/api/asset-yields/fii/MXRF11", payload: { rate: 0.01, period: "month" } });
    const badRate = await app.inject({ method: "PUT", url: "/api/asset-yields/b3/MXRF11", payload: { rate: -0.01, period: "month" } });

    expect(badPortfolio.statusCode).toBe(400);
    expect(badRate.statusCode).toBe(400);
    expect(db.assetYields.list()).toEqual([]);
    await app.close();
  });
});
