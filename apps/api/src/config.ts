import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";

export function loadServerConfig(
  root: string,
  processEnvironment: NodeJS.ProcessEnv = process.env
) {
  let fileEnvironment: Record<string, string> = {};

  try {
    fileEnvironment = parse(readFileSync(resolve(root, ".env")));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }

  const environment = { ...fileEnvironment, ...processEnvironment };

  return {
    databaseUrl: environment.DATABASE_URL ?? "./data/projeto41.sqlite",
    port: Number(environment.PORT ?? 3001),
    demoMode: environment.DEMO_MODE === "true",
    // a API de testes do supervisor roda sem cotações automáticas nem snapshots
    scheduler: environment.PROJETO41_SCHEDULER !== "off",
    coingeckoApiKey: environment.COINGECKO_API_KEY ?? "",
    brapiToken: environment.BRAPI_TOKEN ?? "",
    timezone: environment.TZ ?? "America/Fortaleza",
    // Ferramentas do banco de testes (zerar, espelhar a produção): só a API de testes do
    // supervisor liga, junto com o caminho do banco de produção a espelhar
    testTools: environment.PROJETO41_TEST_TOOLS === "true",
    productionDatabaseUrl: environment.PROJETO41_PRODUCTION_DATABASE ?? ""
  };
}
