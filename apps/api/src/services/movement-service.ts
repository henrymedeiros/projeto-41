import type { Currency, MovementKind, OperationFunding, PositionChange } from "@projeto41/contracts";
import type { AppDatabase, StoredPosition } from "@projeto41/db";
import { adjustReturnBase, shiftReturnBase } from "./portfolio-service.js";

// Tudo que muda o patrimônio total passa por aqui com um motivo: dinheiro que entrou ou saiu
// da carteira vira movimentação (aporte/resgate) e fica fora da rentabilidade.

export function httpError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

function usdBrl(db: AppDatabase) {
  return db.prices.get("USDBRL")?.price ?? 0;
}

/** Converte entre BRL e USD pela cotação guardada; sem cotação, recusa (400). */
function convert(db: AppDatabase, amount: number, from: Currency, to: Currency) {
  if (from === to) return amount;
  const rate = usdBrl(db);
  if (!(rate > 0)) throw httpError(400, "Cotação do dólar indisponível para converter o valor");
  return from === "USD" ? amount * rate : amount / rate;
}

const positionTitle = (position: StoredPosition) => position.name || "posição";

function findPosition(db: AppDatabase, id: number) {
  const position = db.positions.get(id);
  if (!position) throw httpError(404, "Posição não encontrada");
  return position;
}

/**
 * Entra (`in`) ou sai (`out`) dinheiro de uma posição, na moeda dela. O investido acompanha:
 * soma o que entrou e, na saída, cai na mesma proporção do saldo (o ganho % não muda).
 */
function moveInPosition(db: AppDatabase, position: StoredPosition, direction: "in" | "out", amount: number) {
  if (direction === "in") {
    db.positions.setValues(position.id, {
      currentValue: position.currentValue + amount,
      invested: position.invested > 0 ? position.invested + amount : 0
    });
    return;
  }
  if (amount > position.currentValue + 0.005) {
    throw httpError(400, `O valor é maior que o saldo de "${positionTitle(position)}"`);
  }
  const left = Math.max(0, position.currentValue - amount);
  const share = position.currentValue > 0 ? left / position.currentValue : 0;
  db.positions.setValues(position.id, { currentValue: left, invested: position.invested * share });
}

/** Movimentação registrada pelo usuário; com posição, o saldo dela é ajustado junto. */
export function registerMovement(
  db: AppDatabase,
  input: {
    date: string;
    kind: MovementKind;
    amount: number;
    currency: Currency;
    positionId?: number | null;
    notes?: string;
  }
) {
  return db.transaction(() => {
    if (input.positionId) {
      const position = findPosition(db, input.positionId);
      const amount = convert(db, input.amount, input.currency, position.currency);
      moveInPosition(db, position, input.kind === "contribution" ? "in" : "out", amount);
    }
    return db.contributions.create({
      date: input.date,
      kind: input.kind,
      amount: convert(db, input.amount, input.currency, "BRL"),
      positionId: input.positionId ?? null,
      notes: input.notes || null
    });
  });
}

/**
 * Transferência entre posições: sai de uma e entra na outra de uma vez, então o patrimônio
 * não muda e nada é registrado. O valor vem na moeda informada e é convertido para cada lado.
 */
export function transferBetweenPositions(
  db: AppDatabase,
  input: { fromId: number; toId: number; amount: number; currency: Currency }
) {
  if (input.fromId === input.toId) throw httpError(400, "Escolha posições diferentes para a transferência");
  db.transaction(() => {
    const from = findPosition(db, input.fromId);
    const to = findPosition(db, input.toId);
    moveInPosition(db, from, "out", convert(db, input.amount, input.currency, from.currency));
    moveInPosition(db, to, "in", convert(db, input.amount, input.currency, to.currency));
  });
}

const valueBrl = (db: AppDatabase, position: { currentValue: number; currency: Currency }) =>
  position.currentValue === 0 ? 0 : convert(db, position.currentValue, position.currency, "BRL");

/**
 * Depois de criar, editar ou excluir uma posição: registra a diferença como aporte/resgate
 * (`flow`), corrige a base manual (`base`) ou move a base junto (`adjust`). `return` e
 * `transfer` não registram nada.
 */
export function recordPositionChange(
  db: AppDatabase,
  {
    change,
    before,
    after,
    date,
    label
  }: {
    change: PositionChange | undefined;
    before: StoredPosition | null;
    after: StoredPosition | null;
    date: string;
    label: string;
  }
) {
  if (change !== "flow" && change !== "base" && change !== "adjust") return;
  const deltaBrl = (after ? valueBrl(db, after) : 0) - (before ? valueBrl(db, before) : 0);
  if (Math.abs(deltaBrl) < 0.005) return;
  if (change === "base") {
    adjustReturnBase(db, deltaBrl);
    return;
  }
  if (change === "adjust") {
    shiftReturnBase(db, deltaBrl, date);
    return;
  }
  db.contributions.create({
    date,
    kind: deltaBrl > 0 ? "contribution" : "withdrawal",
    amount: Math.abs(deltaBrl),
    // excluída, a posição não existe mais para ser referenciada: o nome fica na observação
    positionId: after?.id ?? null,
    notes: label
  });
}

export const positionLabel = (prefix: string, position: StoredPosition) => `${prefix}: ${positionTitle(position)}`;

/**
 * Origem do dinheiro de uma compra (ou destino do de uma venda): dinheiro novo/saída vira
 * aporte/resgate; de/para uma posição ajusta o saldo dela; troca entre ativos não registra nada.
 */
export function fundOperation(
  db: AppDatabase,
  operation: { type: "buy" | "sell"; asset: string; date: string; total: number; currency: Currency },
  funding: OperationFunding | undefined
) {
  if (!funding || funding.kind === "swap" || !(operation.total > 0)) return;
  const buying = operation.type === "buy";
  if (funding.kind === "external") {
    db.contributions.create({
      date: operation.date,
      kind: buying ? "contribution" : "withdrawal",
      amount: convert(db, operation.total, operation.currency, "BRL"),
      notes: `${buying ? "Compra" : "Venda"} de ${operation.asset}`
    });
    return;
  }
  const position = findPosition(db, funding.positionId);
  const amount = convert(db, operation.total, operation.currency, position.currency);
  // comprar tira dinheiro da posição; vender devolve
  moveInPosition(db, position, buying ? "out" : "in", amount);
}
