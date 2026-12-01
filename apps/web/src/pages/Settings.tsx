import { useState } from "react";
import { Panel, SectionHeading, Switch } from "../components/ui.js";
import { api } from "../lib/api.js";
import { useToast } from "../lib/toast.js";
import type { Preferences } from "../lib/types.js";

export function SettingsPage({
  preferences,
  onChanged
}: {
  preferences: Preferences;
  onChanged: (preferences: Preferences) => void;
}) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);

  async function setAskReasons(askReasons: boolean) {
    setSaving(true);
    try {
      onChanged(await api<Preferences>("/preferences", { method: "PUT", body: JSON.stringify({ askReasons }) }));
      toast.notify(askReasons ? "O app volta a perguntar o motivo das mudanças" : "Modo simples ligado");
    } catch (error) {
      toast.notify(error instanceof Error ? error.message : "Falha ao salvar a configuração", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings">
      <SectionHeading title="Configurações" subtitle="Preferências do app" />

      <Panel title="Rentabilidade e movimentações">
        <div className="setting-row">
          <div className="setting-text">
            <strong>Perguntar o motivo das mudanças</strong>
            <p>
              Ao editar, criar ou excluir uma posição e ao lançar uma operação, o app pergunta se foi rendimento,
              aporte/resgate ou transferência. Assim a <b>rentabilidade no ano</b> desconta o dinheiro que entrou ou
              saiu da carteira.
            </p>
            <p>
              <b>Desligado (modo simples):</b> nada é perguntado e toda mudança conta como rendimento, como era antes.
              Para descontar um aporte, registre-o em Movimentações.
            </p>
          </div>
          <Switch
            checked={preferences.askReasons}
            disabled={saving}
            label="Perguntar o motivo das mudanças"
            onChange={(checked) => void setAskReasons(checked)}
          />
        </div>
        <p className="setting-foot">As movimentações já registradas continuam valendo nos dois modos.</p>
      </Panel>
    </div>
  );
}
