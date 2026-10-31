import { z } from "zod";

export const portfolioSchema = z.enum(["crypto", "b3"]);
export const operationTypeSchema = z.enum(["buy", "sell"]);
export const currencySchema = z.enum(["BRL", "USD"]);

export const operationSchema = z.object({
  id: z.number().int().positive().optional(),
  portfolio: portfolioSchema,
  type: operationTypeSchema,
  asset: z.string().trim().min(1).transform((value) => value.toUpperCase()),
  date: z.string().date(),
  quantity: z.number().positive(),
  total: z.number().nonnegative(),
  currency: currencySchema,
  notes: z.string().trim().optional()
});

// Categorias customizadas (criadas na Alocação) usam a chave custom_<nome sem acento>.
export const customCategoryPattern = /^custom_[a-z0-9]+(?:_[a-z0-9]+)*$/;

export function isCustomCategory(category: string) {
  return customCategoryPattern.test(category);
}

/** Chave de uma categoria customizada a partir do nome digitado; null se não sobrar letra ou número. */
export function customCategoryKey(label: string) {
  const slug = label
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .slice(0, 40)
    .replace(/^_+|_+$/g, "");
  return slug ? `custom_${slug}` : null;
}

export const manualPositionSchema = z.object({
  id: z.number().int().positive().optional(),
  category: z.union([
    z.enum(["dollar", "cash", "reserve", "fixed_income", "global"]),
    z.string().regex(customCategoryPattern)
  ]),
  name: z.string().trim().min(1, "Informe o nome da posição"),
  invested: z.number().nonnegative().default(0),
  currentValue: z.number().nonnegative(),
  currency: currencySchema.default("BRL"),
  notes: z.string().trim().optional(),
  // rendimento: cdi = % do CDI (1 = 100%), fixed = prefixado ao ano (0.12 = 12%), none = não rende
  yieldType: z.enum(["cdi", "fixed", "none"]).default("none"),
  yieldRate: z.number().min(0).max(10).default(0)
});

/** Rendimento sugerido ao criar uma posição: 100% do CDI para Real e Reserva, nada nas outras. */
export function defaultPositionYield(category: string) {
  return category === "cash" || category === "reserve"
    ? { yieldType: "cdi" as const, yieldRate: 1 }
    : { yieldType: "none" as const, yieldRate: 0 };
}

// Rendimento de um ativo das carteiras (APY de staking, dividend yield): taxa como fração
// (0.08 = 8%) ao ano ou ao mês. Taxa 0 = sem rendimento.
export const assetYieldSchema = z.object({
  rate: z.number().min(0).max(10),
  period: z.enum(["year", "month"]).default("year")
});

// Movimentação: dinheiro que entrou (aporte) ou saiu (resgate) da carteira. Não conta na
// rentabilidade. O valor gravado é sempre em BRL.
export const movementKindSchema = z.enum(["contribution", "withdrawal"]);

export const contributionSchema = z.object({
  id: z.number().int().positive().optional(),
  date: z.string().date(),
  kind: movementKindSchema.default("contribution"),
  amount: z.number().positive(),
  // posição onde o dinheiro entrou ou de onde saiu (opcional)
  positionId: z.number().int().positive().nullable().optional(),
  notes: z.string().trim().optional()
});

/** Nova movimentação: o valor vem na moeda informada e, com posição, ajusta o saldo dela. */
export const movementInputSchema = contributionSchema.extend({
  currency: currencySchema.default("BRL")
});

// O que uma mudança no valor de uma posição representa:
// return = rendimento/perda (conta na rentabilidade), flow = aporte/resgate (vira movimentação),
// transfer = veio de/foi para outra posição (nada a registrar), base = faltou ou sobrou no
// cadastro (corrige a base manual da rentabilidade), adjust = só corrige o valor (a base
// da rentabilidade acompanha, sem virar movimentação).
export const positionChangeSchema = z.enum(["return", "flow", "transfer", "base", "adjust"]);

// De onde veio o dinheiro de uma compra (ou para onde foi o de uma venda):
// external = dinheiro novo / saiu da carteira (vira movimentação), position = de/para uma
// posição (ajusta o saldo dela), swap = troca entre ativos (nada a registrar).
export const operationFundingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("external") }),
  z.object({ kind: z.literal("swap") }),
  z.object({ kind: z.literal("position"), positionId: z.number().int().positive() })
]);

export type Operation = z.infer<typeof operationSchema>;
export type ManualPosition = z.infer<typeof manualPositionSchema>;
export type ManualPositionInput = z.input<typeof manualPositionSchema>;
export type Contribution = z.infer<typeof contributionSchema>;
export type MovementKind = z.infer<typeof movementKindSchema>;
export type PositionChange = z.infer<typeof positionChangeSchema>;
export type OperationFunding = z.infer<typeof operationFundingSchema>;
export type Portfolio = z.infer<typeof portfolioSchema>;
export type AssetYield = z.infer<typeof assetYieldSchema>;
export type Currency = z.infer<typeof currencySchema>;

