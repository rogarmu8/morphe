// Shared by the tests: throwaway folders, a HOME with the scripted model installed, and ways to run morphe.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAIN = path.join(import.meta.dirname, "..", "src", "main.ts");

// Makes `dir` the home folder of this process (os.homedir() reads HOME, or USERPROFILE on Windows). Returns a function
// that puts the old one back.
export function setHome(dir: string) {
  const old = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = dir;
  return () => { for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k]; else process.env[k] = v; };
}

// A fresh, empty folder (its real path, as morphe sees it).
export const tmp = (name = "t") => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `morphe-${name}-`)));

// Writes files under root, e.g. { ".morphe/tools.ts": "..." }.
export function write(root: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

// A HOME with the scripted model installed as your own provider: MORPHE_MODEL=fake/<script>.
export const home = () =>
  write(tmp("home"), { ".morphe/providers/fake.ts": fs.readFileSync(path.join(import.meta.dirname, "fake-provider.ts"), "utf8") });

type Run = { home: string; cwd: string; env?: Record<string, string>; input?: string };

// The environment morphe runs in: nothing from the developer's own settings or keys.
function env({ home, env = {} }: Run) {
  const clean = Object.entries(process.env).filter(([k]) => !/^(MORPHE_|ANTHROPIC_|OPENAI_|DEEPSEEK_|OPENROUTER_)/.test(k));
  return { ...Object.fromEntries(clean), HOME: home, USERPROFILE: home, ...env }; // Windows' home is USERPROFILE
}

// Runs morphe to the end.
export function morphe(args: string[], run: Run) {
  const r = spawnSync(process.execPath, ["--no-warnings", MAIN, ...args],
    { cwd: run.cwd, env: env(run), input: run.input ?? "", encoding: "utf8", timeout: 30_000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

// Starts morphe and returns at once; `exited` resolves with its exit code.
export function start(args: string[], run: Run): { child: ChildProcess; exited: Promise<number | null> } {
  const child = spawn(process.execPath, ["--no-warnings", MAIN, ...args], { cwd: run.cwd, env: env(run), stdio: "pipe" });
  return { child, exited: new Promise((resolve) => child.on("exit", (code) => resolve(code))) };
}

export async function until(ok: () => boolean, ms = 10_000) {
  for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 50)))
    if (Date.now() > end) throw new Error("timed out waiting");
}

// A shell variable holding a pid ($$, $!) as the pid Node sees: Git Bash's own pids aren't Windows', and its /proc
// says which Windows pid each one is.
export const pidOf = (variable: string) => `$(cat /proc/${variable}/winpid 2>/dev/null || echo ${variable})`;

// Tests of POSIX signals and process groups, which Windows doesn't have.
export const posixOnly = { skip: process.platform === "win32" && "no POSIX signals or process groups on Windows" };

export function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export const sessions = (home: string) => fs.readdirSync(path.join(home, ".morphe", "sessions"));
export const sessionFile = (home: string, id: string, file: string) => path.join(home, ".morphe", "sessions", id, file);
export const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
