// The agent loop, the context layer and sessions, run in this process against a scripted model.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Connector, Message, Reply, Request } from "../src/connector.ts";
import type { Agent } from "../src/loop.ts";
import { alive, pidOf, setHome, tmp, until } from "./helpers.ts";

setHome(tmp("home")); // before morphe's files read it
const { Context } = await import("../src/context.ts");
const { Rejected } = await import("../src/connector.ts");
const { ask } = await import("../src/loop.ts");
const { tools } = await import("../src/tools.ts");
const { openSession } = await import("../src/sessions.ts");

type Step = (req: Request) => Partial<Reply>;

// An agent whose model plays `steps` in order, one per call; `sent` keeps the messages of every call.
function scripted(window = 100_000) {
  const steps: Step[] = [], sent: Message[][] = [];
  const model: Connector = {
    name: "test/scripted",
    window,
    async call(req) {
      sent.push(structuredClone(req.messages));
      const step = steps.shift();
      if (!step) throw new Error("the script ran out");
      return { model: "test", content: [], stop: "end", usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 }, ...step(req) };
    },
  };
  const ui = { text() {}, thinking() {}, toolStart() {}, toolEnd() {}, notice() {}, turnEnd() {} };
  const cwd = tmp("proj");
  const agent: Agent = { model, ctx: new Context(cwd, undefined, window), system: "test", skills: [], ui };
  return { agent, steps, sent, cwd, file: agent.ctx.session.transcript };
}

const say = (text: string): Step => () => ({ content: [{ type: "text", text }] });
const call = (input: object, name = "bash"): Step => () => ({ content: [{ type: "tool_call", id: "c1", name, input }], stop: "tool_use" });
const bash = (command: string) => call({ command });
// A bash call that edits the transcript with a line of JavaScript on t, the parsed transcript.
const edit = (file: string, js: string) => bash(`"${process.execPath}" -e 'const fs=require("fs");` +
  `let t=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));${js};fs.writeFileSync(process.argv[1],JSON.stringify(t))' "${file}"`);
const go = (agent: Agent, text = "hi", signal = new AbortController().signal) => ask(agent, text, signal);
const texts = (m: Message) => m.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
const first = (m: Message) => m.content[0];
const records = (agent: Agent) =>
  fs.readFileSync(agent.ctx.session.record, "utf8").trim().split("\n").map((line) => JSON.parse(line));

test("the model's edit of its transcript is what the next call sends; the record keeps just the change", async () => {
  const s = scripted();
  s.steps.push(edit(s.file, 't[0].content[0].text="EDITED"'), say("done"));
  assert.deepEqual(await go(s.agent), { text: "done", status: "done" });
  assert.deepEqual(first(s.sent[1][0]), { type: "text", text: "EDITED" });
  const change = records(s.agent).find((r) => r.type === "edit");
  assert.deepEqual([change.at, change.remove, change.insert.length], [0, 1, 1]);
});

test("an edit the API rejects is undone, and the model is told why", async () => {
  const s = scripted();
  s.steps.push(edit(s.file, 't[0].content[0].text="EDITED"'), () => { throw new Rejected("400 bad edit"); }, say("ok"));
  assert.equal((await go(s.agent)).text, "ok");
  assert.deepEqual(first(s.sent[2][0]), { type: "text", text: "hi" });
  assert.match(texts(s.sent[2].at(-1)!), /the API rejected your edit.*400 bad edit/);
  assert.deepEqual(first(JSON.parse(fs.readFileSync(s.file, "utf8"))[0]), { type: "text", text: "hi" });
});

test("an edit that isn't a transcript is refused; the note comes after the tool results", async () => {
  const s = scripted();
  s.steps.push(bash(`echo '[{"role":"user","content":"hi"}]' > "${s.file}"`), say("ok"));
  assert.equal((await go(s.agent)).text, "ok");
  assert.equal(s.sent[1].length, 3);
  assert.equal(first(s.sent[1][2]).type, "tool_result");
  assert.match(texts(s.sent[1][2]), /was refused.*message 0: content must be an array of parts/);
  assert.equal(JSON.parse(fs.readFileSync(s.file, "utf8")).length, 4);
});

test("a reply cut off at the output limit doesn't run its calls", async () => {
  const s = scripted();
  s.steps.push(() => ({ content: [{ type: "tool_call", id: "c1", name: "bash", input: { command: "touch ran" } }], stop: "max_tokens" }),
    say("ok"));
  await go(s.agent);
  assert.match(JSON.stringify(first(s.sent[1].at(-1)!)), /cut off at the output token limit/);
  assert.ok(!fs.existsSync(path.join(s.cwd, "ran")));
});

test("when the context no longer fits, the model's summary replaces it", async () => {
  const s = scripted();
  s.steps.push(() => { throw new Rejected("400 prompt is too long: 1200000 tokens > 1000000 maximum"); },
    say("THE SUMMARY"), say("after"));
  assert.equal((await go(s.agent)).text, "after");
  assert.match(texts(s.sent[1].at(-1)!), /Write the summary/);
  assert.match(texts(s.sent[2][0]), /THE SUMMARY/);
  assert.equal(s.agent.ctx.messages.length, 2);
  assert.ok(records(s.agent).some((r) => r.type === "summary"));
});

test("other servers' ways of saying the context is too long lead to a summary too", async () => {
  const s = scripted();
  s.steps.push(() => { throw new Rejected("400 the request exceeds the available context size, try increasing it"); },
    say("S"), say("after"));
  assert.equal((await go(s.agent)).text, "after");
});

test("the summary request is the conversation as text, cut to fit, and cut more if it still doesn't", async () => {
  const s = scripted(10_000);
  s.steps.push(() => { throw new Rejected("prompt is too long"); }, () => { throw new Rejected("prompt is too long"); },
    say("S"), say("after"));
  const reqs: Request[] = [];
  const call = s.agent.model.call;
  s.agent.model.call = (req) => (reqs.push(req), call(req));
  assert.equal((await go(s.agent, "y".repeat(30_000))).text, "after");
  const [first, second] = [texts(s.sent[1][0]), texts(s.sent[2][0])];
  assert.ok(first.startsWith("<conversation>\n[user]\nyyy") && /Write the summary/.test(first));
  assert.ok(first.length > 20_000 && first.length < 21_000 && second.length < 11_000, `${first.length} ${second.length}`);
  assert.deepEqual(reqs[1].tools, [], "no tools: the reply is the summary");
});

test("a call that wouldn't fit is summarized first; three summaries in a turn is the limit", async () => {
  const s = scripted(200);
  s.steps.push(say("short"), say("after"));
  assert.equal((await go(s.agent, "x".repeat(1000))).text, "after");
  assert.match(texts(s.sent[0].at(-1)!), /Write the summary/);

  const t = scripted();
  const tooLong = () => { throw new Rejected("prompt is too long"); };
  t.steps.push(tooLong, say("S"), tooLong, say("S"), tooLong, say("S"), tooLong);
  await assert.rejects(go(t.agent), /keeps overflowing/);
});

test("a refusal ends the turn, and its partial reply is left out of the context", async () => {
  const s = scripted();
  s.steps.push(() => ({ stop: "refusal", content: [{ type: "text", text: "partial" },
    { type: "tool_call", id: "c1", name: "bash", input: { command: "touch ran" } }] }), say("ok"));
  assert.equal((await go(s.agent)).status, "refused");
  assert.ok(!fs.existsSync(path.join(s.cwd, "ran")));
  assert.deepEqual(s.agent.ctx.messages.map((m) => m.role), ["user"]);
  assert.ok(records(s.agent).some((r) => r.type === "skipped" && r.why === "refusal"));
  await go(s.agent, "again");
  assert.deepEqual(s.sent[1].map((m) => m.role), ["user"], "the two user messages go as one");
  assert.match(texts(s.sent[1][0]), /^hi\n[\s\S]*again/);
});

test("after a turn that failed, the next one still sends user and assistant messages in turn", async () => {
  const s = scripted();
  s.steps.push(bash("echo one"), () => { throw new Error("the API is down"); }, say("ok"));
  await assert.rejects(go(s.agent), /the API is down/);
  assert.equal((await go(s.agent, "again")).text, "ok");
  assert.deepEqual(s.sent[2].map((m) => m.role), ["user", "assistant", "user"]);
  assert.deepEqual(s.sent[2][2].content.map((p) => p.type), ["tool_result", "text", "text", "text"]);
  assert.equal(s.agent.ctx.messages.length, 5, "the transcript itself is unchanged");
});

test("an empty reply is left out and the model is asked again; three in a row end the turn", async () => {
  const s = scripted();
  s.steps.push(say(""), say("answer"));
  assert.equal((await go(s.agent)).text, "answer");
  assert.match(texts(s.sent[1].at(-1)!), /your reply was empty/);
  assert.deepEqual(s.agent.ctx.messages.map((m) => m.role), ["user", "assistant"]);
  const t = scripted();
  t.steps.push(say(""), say(" "), say(""));
  assert.deepEqual(await go(t.agent), { text: "", status: "done" });
});

test("a lost connection is tried again; an error that isn't one ends the turn at once", async () => {
  const s = scripted(), notices: string[] = [];
  s.agent.ui.notice = (text) => notices.push(text);
  s.steps.push(() => { throw new Error("Connection error."); }, say("ok"));
  assert.equal((await go(s.agent)).text, "ok");
  assert.match(notices.join(), /Connection error\. \(trying again in 2s\)/);
  const t = scripted();
  t.steps.push(() => { throw Object.assign(new Error("401 invalid x-api-key"), { status: 401 }); });
  await assert.rejects(go(t.agent), /invalid x-api-key/);
});

test("Ctrl-C stops the running command and the turn", async () => {
  const s = scripted();
  s.steps.push(bash("sleep 30"));
  const stop = new AbortController(), began = Date.now();
  setTimeout(() => stop.abort(), 300);
  assert.equal((await go(s.agent, "hi", stop.signal)).status, "interrupted");
  assert.ok(Date.now() - began < 5000);
  assert.match(JSON.stringify(first(s.agent.ctx.messages.at(-1)!)), /interrupted by the user/);
});

test("Ctrl-C while a reply streams in: what came before it is dropped, not taken for the answer", async () => {
  const s = scripted(), stop = new AbortController();
  s.steps.push(() => { stop.abort(); return { content: [{ type: "text", text: "The fix is to chan" }] }; });
  assert.equal((await go(s.agent, "hi", stop.signal)).status, "interrupted");
  assert.deepEqual(s.agent.ctx.messages.map((m) => m.role), ["user"]);
  assert.ok(!records(s.agent).some((e) => e.type === "skipped" || e.type === "note"));
  assert.equal(s.agent.ctx.meta.turn, 0);
});

test("morphe's keys and tokens are cut out of tool output, from the environment or saved by morphe login", async () => {
  const env = "sk-env-0123456789abcdef", saved = "sk-saved-0123456789abcdef", token = "chatgpt-access-0123456789";
  process.env.DEEPSEEK_API_KEY = env;
  fs.mkdirSync(path.join(os.homedir(), ".morphe"), { recursive: true });
  fs.writeFileSync(path.join(os.homedir(), ".morphe", "auth.json"),
    JSON.stringify({ keys: { openrouter: saved, x: "short" }, chatgpt: { access: token, refresh: "", expires: 0 } }));
  try {
    const s = scripted();
    s.steps.push(bash(`echo "a ${env} b ${saved} c ${token} d short"`), say("done"));
    await go(s.agent);
    const output = JSON.stringify(records(s.agent).filter((e) => e.message?.role === "user"));
    assert.ok(![env, saved, token].some((secret) => output.includes(secret)));
    assert.match(output, /a \[morphe: secret hidden\] b \[morphe: secret hidden\] c \[morphe: secret hidden\] d short/);
    if (process.platform !== "win32") assert.equal(fs.statSync(path.dirname(s.agent.ctx.session.dir)).mode & 0o777, 0o700);
  } finally {
    delete process.env.DEEPSEEK_API_KEY;
    fs.rmSync(path.join(os.homedir(), ".morphe", "auth.json"));
  }
});

test("calls left without results (morphe was stopped) are answered when the session continues", async () => {
  const s = scripted();
  s.agent.ctx.messages.push({ role: "user", content: [{ type: "text", text: "go" }] },
    { role: "assistant", content: [{ type: "tool_call", id: "x1", name: "bash", input: { command: "true" } }] });
  s.agent.ctx.save();
  const resumed: Agent = { ...s.agent, ctx: new Context(s.cwd, s.agent.ctx.session.id, 100_000) };
  s.steps.push(say("ok"));
  await go(resumed, "next");
  assert.deepEqual(s.sent[0].at(-1)!.content.slice(0, 2), [
    { type: "tool_result", id: "x1", output: "[morphe] no result: morphe stopped before this finished" },
    { type: "text", text: "next" },
  ]);
});

test("/skill:<name> loads the skill, even one only you can load; the title is what was typed", async () => {
  const s = scripted(), file = path.join(tmp("skill"), "SKILL.md");
  fs.writeFileSync(file, "---\nname: x\ndescription: d\n---\nSKILL BODY\n");
  s.agent.skills = [{ name: "x", description: "d", path: file, manual: true }];
  s.steps.push(say("ok"));
  await go(s.agent, "/skill:x do it");
  assert.ok(texts(s.sent[0][0]).startsWith(`<skill name="x" location="${file}">\nReferences are relative to ` +
    `${path.dirname(file)}.\n\nSKILL BODY\n</skill>\n\ndo it`), "the instructions, without the frontmatter, then the request");
  assert.equal(s.agent.ctx.meta.title, "/skill:x do it");
});

test("/morph is short for /skill:morph", async () => {
  const s = scripted(), file = path.join(tmp("skill"), "SKILL.md");
  fs.writeFileSync(file, "---\nname: morph\ndescription: d\n---\nMORPH BODY\n");
  s.agent.skills = [{ name: "morph", description: "d", path: file }];
  s.steps.push(say("ok"), say("ok"));
  await go(s.agent, "/morph only the tests");
  assert.match(texts(s.sent[0][0]), /^<skill name="morph"[\s\S]*MORPH BODY\n<\/skill>\n\nonly the tests\n\[morphe\] turn/);
  await go(s.agent, "/morphology");
  assert.ok(texts(s.sent[1].at(-1)!).startsWith("/morphology\n[morphe] turn"), "only the word morph");
});

test("a tool that fails, or doesn't exist, gives the model an error rather than ending the turn", async () => {
  const s = scripted();
  tools.boom = { spec: { name: "boom", description: "", parameters: {} }, run: async () => { throw new Error("kaput"); } };
  s.steps.push(() => ({ stop: "tool_use", content: [
    { type: "tool_call", id: "a", name: "boom", input: {} }, { type: "tool_call", id: "b", name: "nope", input: {} }] }), say("ok"));
  try { assert.equal((await go(s.agent)).text, "ok"); } finally { delete tools.boom; }
  const [a, b] = s.sent[1].at(-1)!.content;
  assert.match(JSON.stringify(a), /boom failed: kaput/);
  assert.match(JSON.stringify(b), /no tool named nope/);
});

test("bash: a long output shows its head and tail; the file keeps all of it", async () => {
  const s = scripted();
  s.steps.push(bash("head -c 100000 /dev/zero | tr '\\0' a"), say("ok"));
  await go(s.agent);
  const result = first(s.sent[1].at(-1)!);
  assert.ok(result.type === "tool_result");
  const file = result.output.match(/70000 bytes cut; the full output is in (\S+) …/)?.[1];
  assert.ok(file, result.output.slice(15_000, 15_200));
  assert.equal(fs.statSync(file).size, 100_000);
  assert.ok(result.output.length < 31_000);
});

test("bash: a command past its timeout is killed, with everything it started", async () => {
  const s = scripted();
  s.steps.push(call({ command: `sleep 30 & echo ${pidOf("$!")} > bg; sleep 30`, timeout_s: 1 }), say("ok"));
  const began = Date.now();
  await go(s.agent);
  assert.ok(Date.now() - began < 5000);
  assert.match(JSON.stringify(first(s.sent[1].at(-1)!)), /killed after 1s timeout/);
  const bg = Number(fs.readFileSync(path.join(s.cwd, "bg"), "utf8"));
  await until(() => !alive(bg));
});

test("a new session writes nothing until something is said", () => {
  const ctx = new Context(tmp(), undefined, 1000);
  assert.ok(!fs.existsSync(ctx.session.transcript));
  ctx.user([{ type: "text", text: "hello" }]);
  assert.ok(fs.existsSync(ctx.session.transcript) && fs.existsSync(ctx.session.meta));
});

test("'latest' is the newest session in a folder; a live lock keeps others out, a dead one is taken over", async () => {
  const cwd = tmp(), said = (ctx: InstanceType<typeof Context>, text: string) => {
    ctx.remember(text);
    ctx.user([{ type: "text", text }]);
  };
  const older = new Context(cwd, undefined, 1000);
  said(older, "older");
  await new Promise((r) => setTimeout(r, 20));
  const newer = new Context(cwd, undefined, 1000);
  said(newer, "newer");
  assert.equal(openSession(cwd, "latest").id, newer.session.id);

  const other = spawn("sleep", ["30"]); // stands in for another morphe
  await until(() => other.pid !== undefined);
  fs.writeFileSync(path.join(older.session.dir, "lock"), String(other.pid));
  assert.throws(() => new Context(cwd, older.session.id, 1000), /open in another morphe/);
  other.kill("SIGKILL");
  await until(() => other.exitCode !== null || other.signalCode !== null);
  assert.equal(new Context(cwd, older.session.id, 1000).meta.title, "older");
});
