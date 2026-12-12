// The tools. There is one, bash: from it the model builds whatever the task needs.
// A tool is a spec the model sees and a run function that returns text. To add one, add it to `tools`, or extend
// them in ~/.morphe/tools.ts or a project's .morphe/tools.ts (see overrides.ts).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BASH, DEFAULT_TIMEOUT_S, HIDDEN_ENV, MAX_OUTPUT } from "./config.ts";
import type { ToolSpec } from "./connector.ts";

const WINDOWS = process.platform === "win32";
const NO_BASH = "[morphe] there's no bash to run this in, so nothing ran. On Windows, morphe uses Git Bash, from Git for Windows \
(https://git-scm.com/downloads/win); MORPHE_BASH can point at another bash.exe. Tell the user.";

export type Tool = {
  spec: ToolSpec;
  // outFile: a fresh file in the session's out/ folder, for the tool's full output.
  run(input: any, ctx: { cwd: string; outFile: string; signal: AbortSignal }): Promise<string>;
};

// A command's process group: what a timeout, Ctrl-C or morphe's exit kills. On Linux and macOS it's the group the command
// leads (detached), and a job it leaves in the background (nohup CMD &) stays in it. Windows has no groups, but Git
// Bash has its own: each command writes its bash's id there ($$, which is also its group's) to `idFile`, and kills go
// through Git Bash's kill, the only one that reaches a background job (it isn't in the command's Windows process tree).
type Group = { pid: number; idFile: string };

// The groups of morphe's commands that still have something running: the command, or a job it left in the background.
// When morphe exits, they go with it, so a server the model started doesn't outlive the session and keep its port.
const running = new Set<Group>();
process.on("exit", () => running.forEach(killGroup));

const bash: Tool = {
  spec: {
    name: "bash",
    description: "Run a bash command. Returns combined stdout+stderr and the exit code.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout_s: { type: "integer", description: `seconds before the command is killed (default ${DEFAULT_TIMEOUT_S})` },
      },
      required: ["command"],
    },
  },

  run(input, { cwd, outFile, signal }) {
    if (typeof input?.command !== "string") return Promise.resolve("[morphe] bash: `command` must be a string; nothing ran");
    shell ??= findBash() ?? false;
    if (!shell) return Promise.resolve(NO_BASH);
    const timeout = Math.min(Number(input.timeout_s) > 0 ? Number(input.timeout_s) : DEFAULT_TIMEOUT_S, 86_400);
    running.forEach((group) => groupAlive(group) || forget(group)); // groups whose jobs have all ended
    const env = { ...process.env };
    // morphe's API keys are left out, so they don't end up in logs or test runs by accident. That hides them from no
    // command that goes looking: they're in morphe's own environment (/proc), and `morphe login`'s are in ~/.morphe/auth.json.
    for (const name of HIDDEN_ENV) delete env[name];

    // Output goes to a file rather than a pipe, so a background job that keeps it open can't make morphe wait.
    const fd = fs.openSync(outFile, "w");
    // detached: the command gets its own process group and no terminal, so a timeout or Ctrl-C kills everything it
    // started, and a command that waits for input fails instead of hanging. (On Windows: its own console, hidden.)
    const group: Group = { pid: 0, idFile: `${outFile}.group` };
    const script = WINDOWS ? `echo $$ > '${group.idFile.replace(/\\/g, "/").replace(/'/g, "'\\''")}'\n${input.command}` : input.command;
    const child = spawn(shell, ["-c", script], { cwd, env, detached: true, windowsHide: true, stdio: ["ignore", fd, fd] });
    fs.closeSync(fd);
    group.pid = child.pid ?? 0;
    if (group.pid) running.add(group);

    let killed = "";
    const kill = (why: string) => { killed = why; killGroup(group); };
    const timer = setTimeout(() => kill(`killed after ${timeout}s timeout`), timeout * 1000);
    const onAbort = () => kill("interrupted by the user");
    signal.addEventListener("abort", onAbort);

    return new Promise((resolve) => {
      const done = (status: string) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        if (!group.pid || !groupAlive(group)) forget(group); // else a background job is still in it
        resolve(`${readOutput(outFile)}\n[${killed || status}]`);
      };
      child.once("exit", (code, sig) => done(`exit ${code ?? sig}`));
      child.once("error", (e) => done(`failed to start: ${e.message}`));
    });
  },
};

export const tools: Record<string, Tool> = { bash };

function killGroup({ pid, idFile }: Group) {
  if (!pid) return;
  if (WINDOWS) {
    const id = bashId(idFile);
    if (id) inBash(`kill -9 -- -${id}`);
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); // if no id yet
  } else try { process.kill(-pid, "SIGKILL"); } catch {}
}

function groupAlive({ pid, idFile }: Group) {
  if (!WINDOWS) { try { process.kill(-pid, 0); return true; } catch (e: any) { return e.code === "EPERM"; } }
  const id = bashId(idFile);
  return id > 0 && inBash(`kill -0 -- -${id}`) === 0;
}

function forget(group: Group) {
  running.delete(group);
  if (WINDOWS) fs.rmSync(group.idFile, { force: true });
}

const bashId = (file: string) => { try { return Number(fs.readFileSync(file, "utf8").trim()) || 0; } catch { return 0; } };
const inBash = (command: string) => spawnSync(shell || "bash", ["-c", command], { stdio: "ignore", windowsHide: true }).status;

// The bash commands run in, found on the first command: MORPHE_BASH, else bash. On Windows that's Git Bash, next to git
// or where Git's installer puts it, and never the bash.exe in System32 or WindowsApps: that one is WSL's, which would
// run the commands in Linux, where morphe's paths don't exist.
let shell: string | false | undefined;
function findBash(): string | undefined {
  if (BASH || !WINDOWS) return BASH || "bash";
  const where = (name: string) =>
    spawnSync("where", [name], { encoding: "utf8", windowsHide: true }).stdout?.split(/\r?\n/).filter(Boolean) ?? [];
  const { ProgramFiles, ProgramW6432, LOCALAPPDATA } = process.env;
  return [
    ...where("git").map((git) => path.join(path.dirname(git), "..", "bin", "bash.exe")), // Git\cmd\git.exe
    ...[ProgramW6432, ProgramFiles, process.env["ProgramFiles(x86)"], LOCALAPPDATA && path.join(LOCALAPPDATA, "Programs")]
      .map((dir) => dir && path.join(dir, "Git", "bin", "bash.exe")),
    ...where("bash").filter((file) => !/\\(System32|WindowsApps)\\/i.test(file)),
  ].find((file): file is string => !!file && fs.existsSync(file));
}

// The output, or its head and tail if it's long (the middle stays in the file). Only those parts are read, so a
// command that prints gigabytes doesn't fill morphe's memory.
function readOutput(file: string) {
  try {
    const size = fs.statSync(file).size, half = Math.floor(MAX_OUTPUT / 2);
    if (size <= MAX_OUTPUT) return fs.readFileSync(file, "utf8");
    const fd = fs.openSync(file, "r"), head = Buffer.alloc(half), tail = Buffer.alloc(half);
    fs.readSync(fd, head, 0, half, 0);
    fs.readSync(fd, tail, 0, half, size - half);
    fs.closeSync(fd);
    return `${head}\n[morphe] … ${size - 2 * half} bytes cut; the full output is in ${file} …\n${tail}`;
  } catch (e: any) {
    return `[morphe] the output can't be read: ${e.message}`;
  }
}
