// The agent loop: send the context to the model, run the tools it calls, append their results, and repeat until it
// replies without calling a tool. Also the last resort: when the context no longer fits, it's replaced by a summary.
// Everything shown to the user goes through UI, so another interface (a web server, an editor, a test) can drive it.
import path from "node:path";
import { savedSecrets } from "./auth.ts";
import { COMPACT_AT, HIDDEN_ENV } from "./config.ts";
import { type Connector, type Message, type Part, Rejected, type Reply } from "./connector.ts";
import type { Context } from "./context.ts";
import { expandSkillCommand, type Skill } from "./skills.ts";
import { tools } from "./tools.ts";

export type UI = {
  text(delta: string): void; thinking(delta: string): void; toolStart(name: string, input: any): void;
  toolEnd(result: string): void; notice(text: string): void; turnEnd(meter: string): void;
};
export type Agent = { model: Connector; ctx: Context; system: string; skills: Skill[]; ui: UI };
export type Outcome = { text: string; status: "done" | "refused" | "interrupted" };

// What APIs say when a request is too big for the model (most from pi's list: packages/ai/src/utils/overflow.ts).
const OVERFLOW = new RegExp([
  "too.(long|large)", "too many tokens", "token limit", "context.(length|window|limit|size)", "maximum context",
  "max(imum)? (prompt|allowed input) length", "exceeds max length", "range of input length", "reduce the length",
  "token count.*exceeds", "exceeds the limit of \\d", "^413\\b",
].join("|"), "i");
const INTERRUPTED: Outcome = { text: "[morphe] interrupted", status: "interrupted" };

// One turn: the user's input goes in, and the model works until it replies without calling a tool.
export async function ask(agent: Agent, input: string, signal: AbortSignal): Promise<Outcome> {
  const { model, ctx, ui } = agent;
  ctx.startClock();
  ctx.adoptEdits();
  ctx.remember(input);
  ctx.user([...ctx.unanswered(), { type: "text", text: expandSkillCommand(input, agent.skills) }]);
  const specs = Object.values(tools).map((t) => t.spec);
  let summaries = 0, empty = 0, overflowed = false;
  for (;;) {
    ctx.adoptEdits();
    let reply: Reply;
    try {
      if (overflowed || ctx.estimate() > ctx.window * COMPACT_AT) await summarize(agent, signal, ++summaries);
      overflowed = false;
      reply = await patiently(ui, signal, () => model.call({ system: agent.system, messages: alternating(ctx.messages),
        tools: specs, signal, onText: ui.text, onThinking: ui.thinking }));
    } catch (e) {
      if (signal.aborted) return INTERRUPTED;
      if (!(e instanceof Rejected)) throw e;
      if (OVERFLOW.test(e.message)) { overflowed = true; continue; }
      if (ctx.restore(e.message)) continue; // the model's edit broke the conversation: undo it and try again
      throw e;
    }
    // A connector may return what had come before Ctrl-C rather than throw: that partial reply is left out.
    if (signal.aborted) return INTERRUPTED;
    ctx.accepted();
    const calls = reply.content.filter((p) => p.type === "tool_call");
    const text = reply.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
    // A refused reply is left out of the context (the record keeps it): sent again, it would only be refused again.
    if (reply.stop === "refusal") {
      ctx.skip(reply, "refusal");
      return finish(ctx, ui, { text: "[morphe] the model declined this request", status: "refused" });
    }
    // So is an empty one, and the model is asked again (twice at most) rather than leaving the user with nothing.
    if (!calls.length && reply.stop !== "max_tokens" && !text.trim()) {
      ctx.skip(reply, "empty");
      if (++empty > 2) return finish(ctx, ui, { text: "", status: "done" });
      ctx.note("[morphe] your reply was empty: answer the user, or call a tool");
      continue;
    }
    ctx.assistant(reply);
    if (!calls.length && reply.stop !== "max_tokens") return finish(ctx, ui, { text, status: "done" });
    // A reply cut off at the output limit may end in a half-written call, so none of its calls run.
    const cut = reply.stop === "max_tokens";
    const results: Part[] = [];
    for (const [i, call] of calls.entries()) {
      ui.toolStart(call.name, call.input);
      const output = cut ? "[morphe] your reply was cut off at the output token limit, so this didn't run"
        : signal.aborted ? "[morphe] interrupted by the user, so this didn't run"
        : await run(call, path.join(ctx.session.out, `${ctx.meta.turn}-${i}.txt`), ctx.meta.cwd, signal);
      ui.toolEnd(output);
      results.push({ type: "tool_result", id: call.id, output });
    }
    if (cut && !calls.length) results.push({ type: "text", text: "[morphe] your reply was cut off at the output token limit" });
    ctx.adoptEdits();
    ctx.user(results);
    if (signal.aborted) return INTERRUPTED;
  }
}

function finish(ctx: Context, ui: UI, outcome: Outcome): Outcome {
  ui.turnEnd(ctx.meterLine());
  ctx.save();
  return outcome;
}

// Runs one tool call. A tool that fails doesn't end the turn: the model gets the error as the result.
async function run(call: Extract<Part, { type: "tool_call" }>, outFile: string, cwd: string, signal: AbortSignal) {
  if (!Object.hasOwn(tools, call.name)) return `[morphe] there is no tool named ${call.name}`;
  try { return hideSecrets(await tools[call.name].run(call.input, { cwd, outFile, signal })); }
  catch (e: any) { return hideSecrets(`[morphe] ${call.name} failed: ${e?.message ?? e}`); }
}

// morphe's own keys and tokens are cut out of every tool's output, wherever they turn up (a test that prints its
// environment, `ps eww`, `cat ~/.morphe/auth.json`), before it reaches the transcript, the record and the provider. That
// catches accidents, not a command set on getting them (one that encodes them first, say): see docs/usage.md.
function hideSecrets(output: string) {
  const secrets = [...HIDDEN_ENV.map((name) => process.env[name] ?? ""), ...savedSecrets()].filter((s) => s.length >= 8);
  return secrets.reduce((text, secret) => text.replaceAll(secret, "[morphe: secret hidden]"), output);
}

// The APIs want user and assistant messages to alternate, but a turn that ended early (an error, Ctrl-C, a refusal)
// leaves two user messages in a row: messages of the same role in a row are sent as one.
function alternating(messages: Message[]): Message[] {
  const out: Message[] = [];
  for (const m of messages) {
    const last = out.at(-1);
    if (last?.role === m.role) out[out.length - 1] = { role: m.role, content: [...last.content, ...m.content] };
    else out.push(m);
  }
  return out;
}

// A lost connection, a timeout, an overloaded or failing server: the SDKs retry those a few times, and past that morphe
// waits and tries again, five more times over about a minute, before the turn ends with the error.
async function patiently<T>(ui: UI, signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try { return await call(); }
    catch (e: any) {
      if (signal.aborted || tries > 5 || !transient(e)) throw e;
      ui.notice(`${e?.message ?? e} (trying again in ${2 ** tries}s)`);
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 2 ** tries * 1000);
        signal.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true });
      });
    }
  }
}

const transient = (e: any) => !(e instanceof Rejected) && (typeof e?.status === "number"
  ? e.status === 408 || e.status === 429 || e.status >= 500
  : /connection|timed? ?out|terminated|socket|network|overloaded|ECONN|EAI_AGAIN|fetch failed/i
    .test(`${e?.name} ${e?.message} ${e?.cause?.code ?? ""}`));

const SUMMARY_REQUEST = `[morphe] The conversation above no longer fits the model's window, so morphe will replace all of it \
with your reply to this message. Write the summary you need to carry on without it: the user's requests, what is \
done, decisions and why, the files involved, the current state (including recent tool results that matter) and the \
next steps. Reply with the summary only.`;

// The last resort. The conversation goes to the model as text (long tool outputs cut, thinking and images left out),
// cut in the middle to about half the window, or less if even that doesn't fit; the summary the model writes of it
// replaces it. More than three in one turn means it can't be made to fit.
async function summarize({ model, ctx, system, ui }: Agent, signal: AbortSignal, nth: number) {
  if (nth > 3) throw new Error("the context keeps overflowing, even after summarizing it");
  ui.notice(`the context no longer fits the window (${ctx.window.toLocaleString("en-US")} tokens): summarizing it`);
  const whole = ctx.messages.map(asText).join("\n\n");
  for (let budget = ctx.window * 2; ; budget = Math.floor(budget / 2)) { // in characters: about half the window
    const text = whole.length <= budget ? whole
      : `${whole.slice(0, Math.floor(budget / 5))}\n[… cut …]\n${whole.slice(-Math.floor((budget * 4) / 5))}`;
    const messages: Message[] =
      [{ role: "user", content: [{ type: "text", text: `<conversation>\n${text}\n</conversation>\n\n${SUMMARY_REQUEST}` }] }];
    let reply: Reply;
    try {
      reply = await patiently(ui, signal, () =>
        model.call({ system, messages, tools: [], signal, onText: () => {}, onThinking: () => {} }));
    } catch (e) {
      if (e instanceof Rejected && OVERFLOW.test(e.message) && budget > 4000) continue;
      throw e;
    }
    const summary = reply.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim();
    if (!summary || reply.stop === "refusal") throw new Error("the context no longer fits, and the model wrote no summary");
    ctx.count(reply);
    return ctx.replace(summary);
  }
}

// A message as text, for the summary.
const asText = (m: Message) => `[${m.role}]\n${m.content.flatMap((p) =>
  p.type === "text" ? [p.text]
  : p.type === "tool_call" ? [`(called ${p.name}: ${JSON.stringify(p.input)})`]
  : p.type === "tool_result" ? [`(result: ${p.output.length > 2000 ? `${p.output.slice(0, 1000)}\n[…]\n${p.output.slice(-1000)}` : p.output})`]
  : p.type === "image" ? ["(an image)"]
  : []).join("\n")}`;
