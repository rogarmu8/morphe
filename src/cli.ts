// The command line interface: the REPL, or one headless task (-p), and how ch's work looks in a terminal.
// main.ts calls run() once the session, the trust decision and the overrides are settled. To give ch another
// interface, replace this file: ask() in loop.ts is the whole agent.
import type { EventEmitter } from "node:events";
import readline from "node:readline";
import { MODEL, WINDOW } from "./config.ts";
import { connect, type Connector } from "./connector.ts";
import { Context } from "./context.ts";
import { ask, type Agent, type UI } from "./loop.ts";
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
    notice: (text) => out.write(`\n${dim(`[ch] ${text}`)}\n`),
    turnEnd: (meter) => out.write(`\n${dim(meter)}\n`),
  };

  let model: Connector, ctx: Context;
  try {
    model = await connect(MODEL);
    ctx = new Context(process.cwd(), opts.session, WINDOW ?? model.window);
  } catch (e: any) {
    console.error(`[ch] ${e.message}`);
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
      console.error(`\n[ch] ${running.signal.aborted ? "interrupted" : `error: ${e.message}`}`);
      exit(running.signal.aborted ? 130 : 1);
    }
    return;
  }

  const overrides = active();
  out.write(dim(`ch · ${model.name} · ${skills.length} skill${skills.length === 1 ? "" : "s"}` +
    `${overrides.length ? ` · overrides: ${overrides.join(", ")}` : ""}\n` +
    `${ctx.session.fresh ? "new session" : `continuing "${ctx.meta.title.slice(0, 60)}"`} · ${ctx.session.dir}\n` +
    `Ctrl-C interrupts, Ctrl-D exits, /skill:<name> loads a skill · ch -s picks a session\n`));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  rl.on("SIGINT", () => (running ? interrupt() : exit(0)));
  const input = inputQueue(rl);
  let text = opts.message;
  for (;;) {
    if (!text) {
      const queued = input.pending(); // typed while ch was busy
      if (!queued) { out.write("\n"); rl.prompt(); }
      const got = await input.next();
      if (got === null) break;
      text = got.trim();
      if (!text) continue;
      if (queued) out.write(`\n> ${text}\n`);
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

// Lines typed while ch is busy wait for their turn, and lines that arrive together (a paste) make one message.
export function inputQueue(rl: EventEmitter, quietMs = 50) {
  const lines: string[] = [];
  let closed = false, wake = () => {};
  rl.on("line", (line: string) => { lines.push(line); wake(); });
  rl.on("close", () => { closed = true; wake(); });
  return {
    pending: () => lines.length > 0,
    // Everything typed so far, once no new line has come for quietMs; null once the input has ended.
    async next(): Promise<string | null> {
      while (!lines.length && !closed) await new Promise<void>((r) => (wake = r));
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
