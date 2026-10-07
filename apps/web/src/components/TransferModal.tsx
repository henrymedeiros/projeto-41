import { ArrowDown } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../lib/api.js";
import { currency as fmtCurrency } from "../lib/format.js";
import { useToast } from "../lib/toast.js";
import type { ManualPosition } from "../lib/types.js";
import { Modal } from "./dialog.js";
import { Button, Field, MoneyInput } from "./ui.js";

type Code = "BRL" | "USD";

export type TransferPrefill = {
  fromId?: number;
  toId?: number;
  amount?: number;
  /** moeda do valor; sem ela, a da posição de origem */
  currency?: Code;
  /** lado já decidido (veio da edição ou da exclusão da posição): não dá para trocar */
  lock?: "from" | "to";
  /** o valor também fica fixo (ex.: excluir a posição leva o saldo inteiro) */
  lockAmount?: boolean;
};

const title = (position: ManualPosition) => position.name || position.institution || "Posição";

/**
 * Transferência entre posições: sai de uma e entra na outra de uma vez, então o patrimônio
 * não muda e a rentabilidade não é afetada. `before` roda antes da transferência (ex.: salvar
 * as outras mudanças da posição que está sendo editada).
 */
export function TransferModal({
  positions,
  prefill = {},
  usdBrl,
  before,
  onClose,
  onDone
}: {
  positions: ManualPosition[];
  prefill?: TransferPrefill;
  usdBrl: number;
  before?: () => Promise<number | void>;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [fromId, setFromId] = useState(prefill.fromId ? String(prefill.fromId) : "");
  const [toId, setToId] = useState(prefill.toId ? String(prefill.toId) : "");
  const [amount, setAmount] = useState(prefill.amount ? String(prefill.amount) : "");
  const [saving, setSaving] = useState(false);

  const from = positions.find((position) => String(position.id) === fromId);
  const to = positions.find((position) => String(position.id) === toId);
  const code: Code = prefill.currency ?? from?.currency ?? "BRL";
  const convert = (value: number, source: Code, target: Code) =>
    source === target ? value : source === "USD" ? value * usdBrl : usdBrl > 0 ? value / usdBrl : 0;
  const value = Number(amount) || 0;
  // o que sai da origem e o que entra no destino, cada um na sua moeda
  const leaves = from ? convert(value, code, from.currency) : 0;
  const arrives = to ? convert(value, code, to.currency) : 0;
  const tooMuch = Boolean(from) && leaves > (from?.currentValue ?? 0) + 0.005;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!from || !to) {
      toast.notify("Escolha a origem e o destino", "error");
      return;
    }
    if (!(value > 0) || tooMuch) {
      toast.notify(tooMuch ? `O valor é maior que o saldo de "${title(from)}"` : "Informe o valor", "error");
      return;
    }
    setSaving(true);
    try {
      // uma posição nova só ganha id ao ser criada: `before` devolve o id dela
      const createdId = await before?.();
      const ids = { fromId: from.id, toId: to.id };
      if (createdId && prefill.lock === "to") ids.toId = createdId;
      await api("/positions/transfer", { method: "POST", body: JSON.stringify({ ...ids, amount: value, currency: code }) });
      onDone();
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao transferir", "error");
    } finally {
      setSaving(false);
    }
  }

  const options = (exclude: string) =>
    positions
      .filter((position) => String(position.id) !== exclude)
      .map((position) => (
        <option key={position.id} value={position.id}>
          {title(position)} · {fmtCurrency(position.currentValue, position.currency)}
        </option>
      ));

  return (
    <Modal title="Transferir entre posições" onClose={onClose} width={460}>
      <form className="stack transfer-form" onSubmit={submit}>
        <p className="form-note">
          O dinheiro sai de uma posição e entra na outra ao mesmo tempo: o patrimônio não muda e a rentabilidade
          não é afetada.
        </p>
        <Field label="De">
          <select value={fromId} disabled={prefill.lock === "from"} onChange={(event) => setFromId(event.target.value)}>
            <option value="" disabled>
              Escolha a origem…
            </option>
            {options(toId)}
          </select>
        </Field>
        <div className="transfer-arrow" aria-hidden>
          <ArrowDown size={16} />
        </div>
        <Field label="Para">
          <select value={toId} disabled={prefill.lock === "to"} onChange={(event) => setToId(event.target.value)}>
            <option value="" disabled>
              Escolha o destino…
            </option>
            {options(fromId)}
          </select>
        </Field>
        <Field
          label={`Valor (${code})`}
          hint={
            tooMuch
              ? `Maior que o saldo de ${title(from!)}.`
              : to && from && to.currency !== from.currency && value > 0
                ? `Entra cerca de ${fmtCurrency(arrives, to.currency)} em ${title(to)}.`
                : undefined
          }
        >
          <div className="input-suffix money-input">
            <span>{code === "USD" ? "US$" : "R$"}</span>
            <MoneyInput
              value={amount}
              placeholder="0,00"
              disabled={prefill.lockAmount}
              autoFocus={!prefill.amount}
              onValueChange={setAmount}
            />
            {from && !prefill.lockAmount && code === from.currency && (
              <button type="button" className="transfer-all" onClick={() => setAmount(String(from.currentValue))}>
                Tudo
              </button>
            )}
          </div>
        </Field>
        <div className="dialog-actions">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Transferindo…" : "Transferir"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
