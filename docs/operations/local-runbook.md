# Operacao Local

## Iniciar

```bash
npm run dev            # API + frontend, recarregam a cada mudanca
npm run dev -- --open  # idem, abrindo o navegador
```

Acesse `http://127.0.0.1:5173`. A API aceita conexoes somente em
`127.0.0.1:3001`. O banco e o real (`DATABASE_URL` do `.env`). Se ja houver uma
instancia no ar, `npm run dev` so avisa e sai. Saida tambem em
`data/projeto41.log`; backup diario criptografado se configurado.

## Autostart

```bash
npm run autostart              # sobe o npm run dev oculto ao entrar no sistema
npm run autostart -- --remove  # desinstala
```

Com o autostart ligado, basta editar o codigo: a instancia ja aberta recarrega
sozinha.

**Mudou a pasta do projeto? Rode `npm run autostart` de novo, ja na pasta
nova.** O autostart guarda o caminho completo do projeto (e, no WSL, a
distribuicao). Rodar de novo substitui a instalacao anterior.

## Precos

Configure `BRAPI_TOKEN` em `.env` para atualizar ativos B3. Cripto usa o
servidor existente e USD/BRL usa a PTAX do Banco Central.

- Cripto: 15 minutos.
- B3: 30 minutos durante o pregao.
- USD/BRL: 2 horas.
- Manual: botao `Atualizar precos`.

Falhas mantem o ultimo valor valido e aparecem na interface.

## Dados

O banco fica em `data/projeto41.sqlite`. Banco, backups e `.env` sao
ignorados pelo Git. Backup diario criptografado na nuvem: veja "Backup na
nuvem" no README (`npm run backup`).

## Verificacao

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

## Demonstracao

```bash
npm run demo
```

A demonstracao abre em `http://127.0.0.1:5174`, usa API em
`127.0.0.1:3101` e banco `data/projeto41-demo.sqlite`. Os dados sao
completamente sinteticos e restaurados a cada inicializacao.
