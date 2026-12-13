#!/usr/bin/env -S node --no-warnings
// The entry point. It reads the command line, finds the session (-s lists them), finds the project and decides
// whether its own files are trusted (trust.ts), and puts the overrides in place (overrides.ts). Only then does it load
// the rest of morphe (cli.ts), so every import sees the right version. Nothing imported here can be replaced.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Options } from "./cli.ts";
import { culprit, install } from "./overrides.ts";
import { folderOf, pickSession } from "./sessions.ts";
import { projectDirs, projectRoot, trusted } from "./trust.ts";

const USAGE = `morphe: a morphic coding harness, one loop and one tool (bash), that the model shapes to each project.
mo is the same command, shorter.

  morphe [message]          start a session, sending the message first if there is one
  morphe -c [message]       continue the last session in this folder
  morphe -s                 list the sessions of every folder, and pick one by number
  morphe --session <id>     continue a session by its id
  morphe -p <message>       headless: do one task, print the reply, exit. With no message, it's read from stdin.
                            Exit status: 0 done, 1 error, 2 bad setup, 3 refused, 130 interrupted.
  morphe login [provider]   log in to anthropic, openai (or your ChatGPT plan), openrouter or deepseek
  morphe logout [provider]  remove a saved key, or end the ChatGPT sign-in (chatgpt)
  morphe model              pick the model and its thinking level from the providers you're logged in to
  morphe model <provider>/<model> [low|medium|high|xhigh|max|default]
                            set them directly

In a session, /help lists the commands.

Settings are environment variables: MORPHE_MODEL, MORPHE_EFFORT, MORPHE_WINDOW, MORPHE_COMPACT_AT, MORPHE_BASE_URL,
MORPHE_API_KEY, MORPHE_TRUST, MORPHE_BASH.`;

const fail = (message: string): never => {
  console.error(`[morphe] ${message}`);
  process.exit(2);
};

const args = process.argv.slice(2), words: string[] = [];
if ((args[0] === "login" || args[0] === "logout") && args.length <= 2) {
  const auth = await import("./auth.ts");
  await auth[args[0]](args[1]).catch((e: Error) => fail(e.message));
  process.exit(0);
}
if (args[0] === "model" && args.length <= 3) {
  await (await import("./models.ts")).model(args[1], args[2]).catch((e: Error) => fail(e.message));
  process.exit(0);
}

const opts: Options = { headless: false, message: "", dirs: [] };
// Override folders that failed to load in an earlier try (see below).
const skipped: string[] = JSON.parse(process.env.MORPHE_SKIP_OVERRIDES ?? "[]");
let pick = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--") { words.push(...args.slice(i + 1)); break; }
  if (a === "-p") opts.headless = true;
  else if (a === "-c") opts.session = "latest";
  else if (a === "-s") pick = true;
  else if (a === "--session") opts.session = args[++i] ?? fail("--session needs a session id");
  else if (a === "-h" || a === "--help") { console.log(USAGE); process.exit(0); }
  else if (a.startsWith("-")) fail(`unknown option ${a} (see morphe --help)`);
  else words.push(a);
}
opts.message = words.join(" ").trim();

try {
  if (pick) opts.session = (await pickSession()) ?? process.exit(0);
  if (opts.session && opts.session !== "latest") process.chdir(folderOf(opts.session)); // a session runs in its folder
  if (opts.headless && !opts.message && process.stdin.isTTY) fail('-p needs a message: morphe -p "fix the failing test"');
  const cwd = process.cwd(), root = projectRoot(cwd), project = await trusted(root, cwd, opts.headless);
  if (project) opts.dirs = projectDirs(root, cwd);
  install(root, project, skipped);
} catch (e: any) {
  fail(e.message);
}

// An override that no longer loads (written for an older morphe, say) mustn't lock you out: morphe starts again
// without its folder, and says why. Node keeps a module that failed to load, so it takes a new process. Stdin is
// still unread here, so the new one gets it.
let cli: typeof import("./cli.ts");
try {
  cli = await import("./cli.ts");
} catch (e: any) {
  const dir = culprit(e);
  if (!dir) throw e;
  const home = os.homedir(), yours = dir === path.join(home, ".morphe");
  console.error(`[morphe] ${yours ? "~/.morphe" : path.relative(process.cwd(), dir) || dir}/ doesn't load, so morphe runs ` +
    `without it: ${String(e.message).split("\n")[0]}${yours ? "" : "\n[morphe] /morph in this project repairs it."}`);
  process.on("SIGINT", () => {}); // Ctrl-C is for the new morphe; this one just waits for it
  const r = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)],
    { stdio: "inherit", env: { ...process.env, MORPHE_SKIP_OVERRIDES: JSON.stringify([...skipped, dir]) } });
  process.exit(r.status ?? 1);
}
if (opts.headless && !opts.message) opts.message = fs.readFileSync(0, "utf8").trim();
if (opts.headless && !opts.message) fail('-p needs a message: morphe -p "fix the failing test"');
await cli.run(opts);
