// Único jeito de rodar o Projeto 41: API (tsx watch) + frontend (Vite), ambos com
// recarga automática, sobre o banco real (DATABASE_URL do .env). É o que o autostart sobe.
//
//   npm run dev               sobe tudo (se já estiver rodando, só avisa)
//   npm run dev -- --open     idem, e abre o navegador quando o app estiver no ar
//
// Saída no terminal e em data/projeto41.log. Uma vez por dia faz o backup
// criptografado do banco (scripts/backup.mjs), se configurado no .env.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { needsBackup, readEnvValue } from "./backup.mjs";

const APP_URL = "http://127.0.0.1:5173";
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const BACKUP_CHECK_MS = 60 * 60_000;

/** Já tem alguém ouvindo nessa porta (outra instância do dev)? */
export function isPortInUse(port, host = "127.0.0.1") {
  return new Promise((done) => {
    const socket = createConnection({ port, host });
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

// ---------- ambiente real ----------

const root = resolve(import.meta.dirname, "..");
const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";
const logPath = resolve(root, "data/projeto41.log");
const stampPath = resolve(root, "data/backup-stamp.json");

function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function log(text) {
  try {
    appendFileSync(logPath, text);
  } catch {
    // sem log em arquivo o app continua funcionando
  }
}

function openBrowser() {
  const [command, args] =
    isWin || process.env.WSL_DISTRO_NAME
      ? ["cmd.exe", ["/c", "start", "", APP_URL]]
      : process.platform === "darwin"
        ? ["open", [APP_URL]]
        : ["xdg-open", [APP_URL]];
  spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => undefined).unref();
}

function backupIfDue(envText) {
  if (!readEnvValue(envText, "PROJETO41_BACKUP_DIR")) return;
  if (!needsBackup(JSON.parse(readText(stampPath) || "null"))) return;
  const child = spawn(process.execPath, [resolve(root, "scripts/backup.mjs")], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  child.stdout.on("data", (chunk) => output("backup", chunk, process.stdout));
  child.stderr.on("data", (chunk) => output("backup", chunk, process.stderr));
}

function output(name, chunk, stream) {
  const text = `[${name}] ${chunk}`;
  stream.write(text);
  log(text);
}

async function main() {
  const open = process.argv.includes("--open");
  const envText = readText(resolve(root, ".env"));
  const apiPort = Number(readEnvValue(envText, "PORT", process.env, "3001"));

  if (await isPortInUse(apiPort)) {
    console.log(`O Projeto 41 já está rodando em ${APP_URL}`);
    if (open) openBrowser();
    return;
  }

  mkdirSync(resolve(root, "data"), { recursive: true });
  try {
    if (statSync(logPath).size > MAX_LOG_BYTES) renameSync(logPath, `${logPath}.old`);
  } catch {
    // ainda não existe log
  }
  log(`\n[dev] ${new Date().toISOString()} iniciando\n`);

  const commands = [
    ["api", ["run", "dev", "-w", "@projeto41/api"]],
    ["web", ["run", "dev", "-w", "@projeto41/web"]]
  ];
  let opened = !open;
  const children = commands.map(([name, args]) => {
    const child = spawn(npm, args, {
      cwd: root,
      detached: !isWin,
      shell: isWin,
      windowsHide: true,
      stdio: ["inherit", "pipe", "pipe"]
    });
    child.stdout.on("data", (chunk) => {
      output(name, chunk, process.stdout);
      if (!opened && name === "web" && stripVTControlCharacters(String(chunk)).includes("Local:")) {
        opened = true;
        openBrowser();
      }
    });
    child.stderr.on("data", (chunk) => output(name, chunk, process.stderr));
    return child;
  });

  backupIfDue(envText);
  const backupTimer = setInterval(() => backupIfDue(envText), BACKUP_CHECK_MS);

  function stop(signal) {
    clearInterval(backupTimer);
    for (const child of children) {
      if (!child.pid) continue;
      if (isWin) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else process.kill(-child.pid, signal);
    }
  }

  process.on("SIGINT", () => stop("SIGTERM"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  await Promise.all(children.map((child) => new Promise((done) => child.on("exit", done))));
  clearInterval(backupTimer);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
