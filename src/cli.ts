// The command line interface: the REPL, or one headless task (-p), and how morphe's work looks in a terminal.
// main.ts calls run() once the session, the trust decision and the overrides are settled. To give morphe another
// interface, replace this file: ask() in loop.ts is the whole agent.
import type { EventEmitter } from "node:events";
import readline from "node:readline";
import { Writable } from "node:stream";
import { handOver, login, logout, type Prompt } from "./auth.ts";
import * as config from "./config.ts";
import { MODEL, WINDOW } from "./config.ts";
import { connect, type Connector } from "./connector.ts";
import { Context } from "./context.ts";
import { ask, type Agent, type UI } from "./loop.ts";
import { model as pickModel } from "./models.ts";
import { active } from "./overrides.ts";
import { systemPrompt } from "./prompt.ts";
import { findSkills } from "./skills.ts";

// What main.ts read from the command line. session: an id, "latest" (-c), or undefined for a new one.
// dirs: the project's folders whose AGENTS.md and .agents/skills are used, root first (none if it isn't trusted).
export type Options = { headless: boolean; session?: string; message: string; dirs: string[] };

export async function run(opts: Options) {
  const out = opts.headless ? process.stderr : process.stdout; // headless: the work on stderr, the reply on stdout
  const dim = (s: string) => (out.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
  let thinking = false;
  const ui: UI = {
    thinking: (d) => { thinking = true; out.write(dim(d)); },
    text: (d) => { if (thinking) out.write("\n\n"); thinking = false; out.write(d); },
    toolStart: (name, input) => {
      thinking = false;
      out.write(`\n${dim(name === "bash" ? `$ ${input?.command}` : `${name} ${JSON.stringify(input)}`)}\n`);
    },
    toolEnd: (result) => out.write(dim(result.trimEnd().split("\n").slice(-8).join("\n")) + "\n"),
    notice: (text) => out.write(`\n${dim(`[morphe] ${text}`)}\n`),
    turnEnd: (meter) => out.write(`\n${dim(meter)}\n`),
  };

  let model: Connector, ctx: Context, broken = false;
  const load = (spec: string): Promise<Connector> => connect(spec).then(
    (m) => { broken = false; return m; },
    (e) => { broken = true; return unusable(spec, e); },
  );
  try {
    // In a session, a model that can't be loaded isn't the end: /model picks another.
    model = await (opts.headless ? connect(MODEL) : load(MODEL));
    ctx = new Context(process.cwd(), opts.session, WINDOW ?? model.window);
  } catch (e: any) {
    console.error(`[morphe] ${e.message}`);
    process.exit(2);
  }
  const skills = findSkills(opts.dirs);
  const system = systemPrompt({ cwd: ctx.meta.cwd, transcriptPath: ctx.session.transcript, skills, dirs: opts.dirs });
  const agent: Agent = { model, ctx, system, skills, ui };

  // Ctrl-C stops the turn, and the command it's running; pressed again, or with nothing running, it exits.
  let running: AbortController | null = null;
  const interrupt = () => (running && !running.signal.aborted ? running.abort() : process.exit(130));
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", () => process.exit(143));
  process.on("SIGHUP", () => process.exit(129));
  if (opts.session === "latest" && ctx.session.fresh) ui.notice("no earlier session in this folder: starting a new one");

  if (opts.headless) {
    running = new AbortController();
    try {
      const { text, status } = await ask(agent, opts.message, running.signal);
      process.stdout.write(text + "\n");
      exit({ done: 0, refused: 3, interrupted: 130 }[status]);
    } catch (e: any) {
      console.error(`\n[morphe] ${running.signal.aborted ? "interrupted" : `error: ${e.message}`}`);
      exit(running.signal.aborted ? 130 : 1);
    }
    return;
  }

  const overrides = active();
  out.write(dim(`morphe · ${model.name} · ${skills.length} skill${skills.length === 1 ? "" : "s"}` +
    `${overrides.length ? ` · overrides: ${overrides.join(", ")}` : ""}\n` +
    `${ctx.session.fresh ? "new session" : `continuing "${ctx.meta.title.slice(0, 60)}"`} · ${ctx.session.dir}\n` +
    `/help lists the commands · Ctrl-C interrupts, Ctrl-D exits · morphe -s picks a session\n`));
  // The output goes through `muted`, so a hidden answer (an API key for /login) isn't echoed.
  let muted = false;
  const output = Object.defineProperty(new Writable({
    write(chunk, _enc, done) { if (!muted) process.stdout.write(chunk); done(); },
  }), "columns", { get: () => process.stdout.columns });
  process.stdout.on("resize", () => output.emit("resize"));
  const rl = readline.createInterface({ input: process.stdin, output, prompt: "> ", terminal: !!process.stdin.isTTY,
    completer: (line: string) => complete(line, skills.map((s) => s.name)) });
  rl.on("SIGINT", () => (running ? interrupt() : exit(0)));
  const input = inputQueue(rl);

  // The questions /login and /model ask, at morphe's own prompt. Ctrl-C while one waits ends the command.
  const io = (signal: AbortSignal): Prompt => ({
    say: (line) => out.write(line + "\n"),
    async ask(question, hidden = false, withdrawn) {
      rl.setPrompt(question);
      rl.prompt();
      muted = hidden;
      try {
        const got = await input.next(withdrawn ? AbortSignal.any([signal, withdrawn]) : signal);
        if (got === null) throw signal.aborted ? Object.assign(new Error("cancelled"), { name: "AbortError" }) : new Error("no answer");
        return got.trim();
      } finally {
        if (hidden && process.stdin.isTTY) out.write("\n");
        muted = false;
        rl.setPrompt("> ");
      }
    },
    handOver: (f) => handOver(f),
    close() {},
  });
  // After /login, /logout or /model: the model the settings now name, from the next message on.
  // /login and /logout pass force so the connector reloads credentials even when the model name stays the same.
  const reload = async (force = false) => {
    (config as any).reloadModel?.(); // an older config.ts of yours may not have it
    const changed = config.MODEL !== agent.model.name;
    if (!force && !changed && !broken) return;
    agent.model = await load(config.MODEL);
    ctx.window = WINDOW ?? agent.model.window;
    if (changed) ui.notice(`now using ${agent.model.name}`);
  };
  const commands: Record<string, Command> = {
    exit: { usage: "/exit", about: "leave morphe (or Ctrl-D)", run: () => exit(0) },
    help: { usage: "/help", about: "list these commands", run: () => out.write(help(commands)) },
    login: { usage: "/login [provider]", about: "log in to anthropic, openai (or your ChatGPT plan), openrouter or deepseek",
      run: async (a, io) => { await login(a[0], io); await reload(true); } },
    logout: { usage: "/logout [provider]", about: "remove a saved key, or end the ChatGPT sign-in (chatgpt)",
      run: async (a, io) => { await logout(a[0], io); await reload(true); } },
    model: { usage: "/model [provider/model] [level]", about: "pick the model and its thinking level",
      run: async (a, io) => { await pickModel(a[0], a[1], io); await reload(); } },
  };

  let text = opts.message;
  for (;;) {
    if (!text) {
      const queued = input.pending(); // typed while morphe was busy
      if (!queued) { out.write("\n"); rl.prompt(); }
      const got = await input.next();
      if (got === null) break;
      text = got.trim();
      if (!text) continue;
      if (queued) out.write(`\n> ${text}\n`);
    }
    const command = text.match(/^\/(?!skill:|morph(?:\s|$))(\S*)[ \t]*(.*)$/); // one line: a paste that starts with / is a message
    if (command) {
      const [, name, rest] = command, c = commands[name === "quit" ? "exit" : name || "help"];
      running = new AbortController();
      try {
        if (!c) ui.notice(`there is no command /${name}: /help lists them`);
        else await c.run(rest.split(/\s+/).filter(Boolean), io(running.signal));
      } catch (e: any) {
        ui.notice(running.signal.aborted ? `/${name}: cancelled` : `/${name}: ${e.message}`);
      }
      running = null;
      text = "";
      continue;
    }
    running = new AbortController();
    try {
      const { status } = await ask(agent, text, running.signal);
      if (status !== "done") ui.notice(status === "refused" ? "the model declined this request" : "interrupted");
    } catch (e: any) {
      ui.notice(running.signal.aborted ? "interrupted" : `error: ${e.message}`);
    }
    running = null;
    text = "";
  }
  exit(0);
}

// A command typed at morphe's prompt: /login, /model...
type Command = { usage: string; about: string; run(args: string[], io: Prompt): unknown };

const help = (commands: Record<string, Command>) =>
  "  [ ] is optional, < > is required\n" + Object.values(commands).map((c) => `  ${c.usage.padEnd(36)} ${c.about}\n`).join("") +
  `  ${"/morph [request]".padEnd(36)} shape morphe to this project (the morph skill)\n` +
  `  ${"/skill:<name> [request]".padEnd(36)} load a skill, then send the request\n`;

// Tab completion of the commands and skills.
export function complete(line: string, skills: string[]): [string[], string] {
  if (!line.startsWith("/") || /\s/.test(line)) return [[], line];
  const all = [...["exit", "help", "login", "logout", "model", "morph"].map((c) => `/${c}`), ...skills.map((s) => `/skill:${s}`)];
  const hits = all.filter((c) => c.startsWith(line));
  return [hits.length ? hits : all, line];
}

// A model that couldn't be loaded: every message says why, until /model picks another.
const unusable = (name: string, e: Error): Connector => ({
  name, window: 200_000,
  call: async () => { throw new Error(`${name} can't be used: ${e.message} (/model picks another, /login logs in)`); },
});

// Lines typed while morphe is busy wait for their turn, and lines that arrive together (a paste) make one message.
export function inputQueue(rl: EventEmitter, quietMs = 50) {
  const lines: string[] = [];
  let closed = false, wake = () => {};
  rl.on("line", (line: string) => { lines.push(line); wake(); });
  rl.on("close", () => { closed = true; wake(); });
  return {
    pending: () => lines.length > 0,
    // Everything typed so far, once no new line has come for quietMs; null once the input has ended.
    // An aborted signal gives null too, and leaves what was typed for the next call.
    async next(signal?: AbortSignal): Promise<string | null> {
      const stop = () => wake();
      signal?.addEventListener("abort", stop, { once: true });
      try {
        while (!lines.length && !closed && !signal?.aborted) await new Promise<void>((r) => (wake = r));
      } finally {
        signal?.removeEventListener("abort", stop);
      }
      if (signal?.aborted) return null;
      for (let seen = -1; seen !== lines.length && !closed;) {
        seen = lines.length;
        await new Promise((r) => setTimeout(r, quietMs));
      }
      return lines.length ? lines.splice(0).join("\n") : null;
    },
  };
}

// Exits once everything written has gone out: a plain process.exit can cut off output still on its way to a pipe.
function exit(code: number) {
  process.stderr.write("", () => process.stdout.write("", () => process.exit(code)));
}
