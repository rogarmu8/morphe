// The tools. There is one, bash: from it the model builds whatever the task needs.
// A tool is a spec the model sees and a run function that returns text. To add one, add it to `tools`, or extend
// them in ~/.ch/tools.ts or a project's .ch/tools.ts (see overrides.ts).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BASH, DEFAULT_TIMEOUT_S, HIDDEN_ENV, MAX_OUTPUT } from "./config.ts";
import type { ToolSpec } from "./connector.ts";

const WINDOWS = process.platform === "win32";
const NO_BASH = "[ch] there's no bash to run this in, so nothing ran. On Windows, ch uses Git Bash, from Git for Windows \
(https://git-scm.com/downloads/win); CH_BASH can point at another bash.exe. Tell the user.";

export type Tool = {
  spec: ToolSpec;
  // outFile: a fresh file in the session's out/ folder, for the tool's full output.
  run(input: any, ctx: { cwd: string; outFile: string; signal: AbortSignal }): Promise<string>;
};

// The process groups of ch's commands that still have something running: the command itself, or a job it left in the
// background (nohup CMD &), which stays in its group. When ch exits, they go with it, so a server the model started
// doesn't outlive the session and keep its port.
const running = new Set<number>();
process.on("exit", () => running.forEach((pid) => killGroup(pid)));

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
    if (typeof input?.command !== "string") return Promise.resolve("[ch] bash: `command` must be a string; nothing ran");
    shell ??= findBash() ?? false;
    if (!shell) return Promise.resolve(NO_BASH);
    const timeout = Math.min(Number(input.timeout_s) > 0 ? Number(input.timeout_s) : DEFAULT_TIMEOUT_S, 86_400);
    running.forEach((pid) => groupAlive(pid) || running.delete(pid)); // groups whose jobs have all ended
    const env = { ...process.env };
    // ch's API keys are left out, so they don't end up in logs or test runs by accident. That hides them from no
    // command that goes looking: they're in ch's own environment (/proc), and `ch login`'s are in ~/.ch/auth.json.
    for (const name of HIDDEN_ENV) delete env[name];

    // Output goes to a file rather than a pipe, so a background job that keeps it open can't make ch wait.
    const fd = fs.openSync(outFile, "w");
    // detached: the command gets its own process group and no terminal, so a timeout or Ctrl-C kills everything it
    // started, and a command that waits for input fails instead of hanging. (On Windows: its own console, hidden.)
    const child = spawn(shell, ["-c", input.command], { cwd, env, detached: true, windowsHide: true, stdio: ["ignore", fd, fd] });
    fs.closeSync(fd);
    if (child.pid) running.add(child.pid);

    let killed = "";
    const kill = (why: string) => { killed = why; killGroup(child.pid); };
    const timer = setTimeout(() => kill(`killed after ${timeout}s timeout`), timeout * 1000);
    const onAbort = () => kill("interrupted by the user");
    signal.addEventListener("abort", onAbort);

    return new Promise((resolve) => {
      const done = (status: string) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        if (child.pid && !groupAlive(child.pid)) running.delete(child.pid); // else a background job is still in it
        resolve(`${readOutput(outFile)}\n[${killed || status}]`);
      };
      child.once("exit", (code, sig) => done(`exit ${code ?? sig}`));
      child.once("error", (e) => done(`failed to start: ${e.message}`));
    });
  },
};

export const tools: Record<string, Tool> = { bash };

function killGroup(pid?: number) {
  if (!pid) return;
  // Windows has no process groups: taskkill ends the command's process tree instead.
  if (WINDOWS) spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else try { process.kill(-pid, "SIGKILL"); } catch {}
}

function groupAlive(pid: number) {
  if (WINDOWS) return false; // no groups: a job left in the background is out of reach once its command has ended
  try { process.kill(-pid, 0); return true; } catch (e: any) { return e.code === "EPERM"; }
}

// The bash commands run in, found on the first command: CH_BASH, else bash. On Windows that's Git Bash, next to git
// or where Git's installer puts it, and never the bash.exe in System32 or WindowsApps: that one is WSL's, which would
// run the commands in Linux, where ch's paths don't exist.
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
// command that prints gigabytes doesn't fill ch's memory.
function readOutput(file: string) {
  try {
    const size = fs.statSync(file).size, half = Math.floor(MAX_OUTPUT / 2);
    if (size <= MAX_OUTPUT) return fs.readFileSync(file, "utf8");
    const fd = fs.openSync(file, "r"), head = Buffer.alloc(half), tail = Buffer.alloc(half);
    fs.readSync(fd, head, 0, half, 0);
    fs.readSync(fd, tail, 0, half, size - half);
    fs.closeSync(fd);
    return `${head}\n[ch] … ${size - 2 * half} bytes cut; the full output is in ${file} …\n${tail}`;
  } catch (e: any) {
    return `[ch] the output can't be read: ${e.message}`;
  }
}
