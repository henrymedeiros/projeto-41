# Distribuição acessível (local-only)

Status: **ideia registrada, nada implementado** (2026-10-15).

## Problema

Hoje, para rodar o Projeto 41, é preciso ter Node 22.13+, fazer `git clone`,
rodar `npm ci` (que compila o `better-sqlite3`, módulo nativo), copiar e editar
o `.env`, rodar `npm run build` e depois `npm run autostart`. Funciona para quem
desenvolve, mas é muita barreira para um usuário comum. O supervisor também
assume que o app é um repositório git: atualiza via `git pull` e recompila na
máquina do usuário.

O objetivo continua sendo local-only (somente `127.0.0.1`, sem login, sem nuvem).
O que muda é só a forma de distribuir.

## Padrões conhecidos

| Padrão | Exemplos | Para o usuário | Custo para o projeto |
| --- | --- | --- | --- |
| Instalador desktop (Electron) | Actual Budget, Obsidian, VS Code | Instala com um clique, atualiza sozinho | Baixo (o backend já é Node); instalador de ~100MB |
| Tauri | Apps novos em geral | Instalador de ~10MB | Alto: backend em Rust ou um binário Node separado |
| Binário único + bandeja + navegador | Ollama, Syncthing, Jellyfin | Baixa um `.exe`, abre no navegador | Médio: Node SEA ou `bun build --compile` |
| Docker | Ghostfolio, Firefly III | Bom para homelab, ruim para leigo no Windows | Baixo |
| `npx projeto41` | Ferramentas de dev | Um comando, mas exige Node | Muito baixo |

Referência mais próxima: o **Actual Budget** (finanças pessoais, local-first,
React + Node + SQLite), que distribui por Electron, Docker e npm em cima do
mesmo núcleo.

## Pré-requisitos (valem para qualquer caminho)

1. **Dados fora da pasta do projeto**: pasta de dados do usuário em cada
   sistema (`%APPDATA%\Projeto41` no Windows, `~/Library/Application Support/Projeto41`
   no macOS, `$XDG_DATA_HOME/projeto41` no Linux) no lugar de `./data`.
2. **Configurações na interface**: `BRAPI_TOKEN`, `COINGECKO_API_KEY`, pasta e
   senha do backup passam a ser salvos no SQLite, com onboarding na primeira
   execução. O `TZ` vem do sistema (`Intl`). O `.env` fica só para desenvolvimento.
3. **JS compilado em produção**: um bundle com esbuild/tsup no lugar do
   `tsx src/server.ts`, sem precisar das devDependencies.
4. **Atualização por releases**: versões no GitHub Releases no lugar de
   `git pull` + rebuild. O supervisor (prévia, rebuild por commit) vira só a
   ferramenta de desenvolvimento.
5. **Instância única e porta livre**: detectar uma instância já rodando e não
   depender fixo da porta 3001.
6. **Segurança do localhost**: validar o header `Host` (e/ou usar um token por
   sessão) contra DNS rebinding, para que um site aberto no navegador não
   consiga chamar a API.

As migrations de banco já existem, e são elas que deixam a atualização
automática segura.

## Opção recomendada para "app de verdade": Electron

O Fastify sobe dentro do processo principal e o React roda numa janela. O
electron-builder entrega:

- instaladores `.exe`, `.dmg` e AppImage;
- auto-update pelo GitHub Releases (electron-updater);
- início com o sistema (`app.setLoginItemSettings`), substituindo o
  `autostart.mjs` e o `windows/autostart.ps1`;
- ícone na bandeja.

O `better-sqlite3` funciona com `electron-rebuild`. O custo é o tamanho do
instalador.

## Alternativa leve: binário único + navegador

### Fluxo do usuário

```
Baixa Projeto41.exe (GitHub Releases)
        │
        ▼
1ª execução ── cria %APPDATA%\Projeto41\ (banco, ícones, log, backups)
        │      registra o início automático com o sistema
        │      cria o atalho no Menu Iniciar / Área de Trabalho
        │      sobe o servidor numa porta livre
        ▼
Abre o navegador em http://127.0.0.1:<porta>
        │
        ▼
Onboarding: token da brapi (opcional), pasta de backup → pronto
```

- **Dia a dia**: o servidor sobe oculto quando o usuário entra no sistema.
  Rodar o atalho de novo inicia uma segunda instância, que encontra a
  primeira pelo arquivo de lock com a porta, pede para ela abrir o navegador e
  se encerra (como o `--open` do supervisor faz hoje). A aba pode ser
  instalada como PWA para abrir em janela própria.
- **Atualização**:
  1. Uma vez por dia o servidor consulta a API do GitHub Releases, e a
     interface mostra um aviso quando sai uma versão nova.
  2. Ao confirmar, o servidor baixa o novo `.exe` e confere o hash.
  3. Como o `.exe` em execução não pode ser sobrescrito no Windows, ele
     renomeia o atual para `.old`, coloca o novo no lugar e reinicia. O
     `.old` é apagado na próxima subida.
  4. Antes das migrations, faz backup automático do banco. Se a versão nova
     não subir, volta para o `.old`.
- **Encerrar**: um botão em Configurações (ou no ícone da bandeja, se houver).

### Build

1. **Bundle da API**: esbuild gera um único `server.cjs`, porque o Node SEA do
   Node 22 exige CommonJS como entrada.
2. **Frontend embutido**: o `dist/` do Vite entra pelo campo `assets` do
   `sea-config.json`. Em runtime é lido com `sea.getAsset()` e servido por uma
   rota própria no lugar do `@fastify/static`.
3. **SQLite**: troca do `better-sqlite3` pelo `node:sqlite` (sem flag desde o
   Node 22.13). As APIs são parecidas (`DatabaseSync`, `prepare`, `run/get/all`).
   As diferenças: não existe `.transaction()` (vira `BEGIN`/`COMMIT` manual)
   e os pragmas passam por `exec`. Sem módulo nativo, o SEA fica simples.
4. **Binário**: `node --experimental-sea-config sea-config.json` gera o blob,
   que é injetado numa cópia do `node.exe` com o `postject`.
5. **CI**: GitHub Actions com matriz Windows/macOS/Linux, publicando o
   release a cada tag `v*`.

O que hoje está no `supervisor.mjs` e no `autostart.mjs` (reiniciar se cair,
instância única, autostart por sistema) vai para dentro do executável.

### Pontos fracos

- **Bandeja**: o Node não tem bandeja nativa. Libs como `systray2` extraem um
  binário auxiliar em Go. Dá para começar sem bandeja.
- **Tamanho**: o executável leva o Node inteiro (~80–100MB, ~30MB zipado).
  No disco fica parecido com o Electron. A economia é de RAM, porque usa o
  navegador que o usuário já tem em vez de um Chromium extra.
- **Assinatura**: um `.exe` sem assinatura mostra o aviso do SmartScreen, que
  só some com certificado pago. No macOS, sem notarização (US$ 99/ano), o
  Gatekeeper bloqueia. Isso vale para o Electron também.
- **Porta aberta**: a proteção contra DNS rebinding (pré-requisito 6) passa a
  ser obrigatória, porque o servidor fica sempre de pé.

## Ordem sugerida

1. Pasta de dados do usuário + configurações na interface (melhora o uso atual
   e serve para qualquer caminho).
2. Troca para `node:sqlite`.
3. Bundle + SEA só para Windows, distribuído como `.exe` portátil (já entrega
   o "baixa e roda").
4. Atualização automática.
5. Bandeja e outros sistemas, se fizer falta.

Canais secundários (`npx`, Docker) saem quase de graça depois dos passos 1 a 3.
