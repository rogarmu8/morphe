// The connectors, against a local stand-in for each API: what they send, and how they read what comes back.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import type { Message, Request } from "../src/connector.ts";
import { tmp } from "./helpers.ts";

process.env.HOME = tmp("home");
for (const k of Object.keys(process.env)) if (/^(CH_|ANTHROPIC_|OPENAI_|DEEPSEEK_|OPENROUTER_)/.test(k)) delete process.env[k];
const { Rejected } = await import("../src/connector.ts");
const { default: anthropic } = await import("../src/providers/anthropic.ts");
const { default: openai } = await import("../src/providers/openai.ts");

type Answer = { status?: number; type: string; body: string };
const json = (x: unknown, status = 200): Answer => ({ status, type: "application/json", body: JSON.stringify(x) });
const sse = (events: string[]): Answer => ({ type: "text/event-stream", body: events.join("") });

// A stand-in API on a local port: `answer` replies to each request, and `got` keeps every request's path, body and
// headers.
async function api(answer: (path: string, body: any) => Answer) {
  const got: { path: string; body: any; headers: http.IncomingHttpHeaders }[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    got.push({ path: req.url!, body, headers: req.headers });
    const a = answer(req.url!, body);
    res.writeHead(a.status ?? 200, { "content-type": a.type });
    res.end(a.body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as any).port}`, got, close: () => server.close() };
}

const hi: Message[] = [{ role: "user", content: [{ type: "text", text: "hi" }] }];
const request = (messages: Message[]): Request => ({
  system: "sys", messages, tools: [{ name: "bash", description: "d", parameters: { type: "object", properties: {} } }],
  signal: new AbortController().signal, onText: () => {}, onThinking: () => {},
});

// ---- Anthropic ------------------------------------------------------------------------------------------------
const modelInfo = (id: string, window: number, maxTokens: number, current = true) => json({
  id, type: "model", display_name: id, created_at: "2026-01-01T00:00:00Z", max_input_tokens: window, max_tokens: maxTokens,
  capabilities: { thinking: { supported: current, types: { adaptive: { supported: current } } }, effort: { supported: current } },
  ...(current ? { allowed_fallback_models: ["claude-opus-5"] } : {}),
});

// A streamed Messages API response made of `blocks`.
function claude(model: string, blocks: any[], stop = "end_turn"): Answer {
  const ev = (type: string, data: object = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const out = [ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model, content: [],
    stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })];
  blocks.forEach((b, index) => {
    const delta = (d: object) => out.push(ev("content_block_delta", { index, delta: d }));
    if (b.type === "text") {
      out.push(ev("content_block_start", { index, content_block: { type: "text", text: "" } }));
      delta({ type: "text_delta", text: b.text });
    } else if (b.type === "thinking") {
      out.push(ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } }));
      delta({ type: "thinking_delta", thinking: b.thinking });
      delta({ type: "signature_delta", signature: b.signature });
    } else if (b.type === "tool_use") {
      out.push(ev("content_block_start", { index, content_block: { ...b, input: {} } }));
      delta({ type: "input_json_delta", partial_json: JSON.stringify(b.input) });
    } else out.push(ev("content_block_start", { index, content_block: b }));
    out.push(ev("content_block_stop", { index }));
  });
  out.push(ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } }), ev("message_stop"));
  return sse(out);
}

async function anthropicApi(answer: (path: string, body: any) => Answer) {
  const server = await api(answer);
  process.env.ANTHROPIC_BASE_URL = server.url;
  process.env.ANTHROPIC_API_KEY = "test";
  return server;
}

test("anthropic: asks the Models API what the model supports, and sends only that", async () => {
  const server = await anthropicApi((path) =>
    path.startsWith("/v1/models/claude-opus-5-5") ? modelInfo("claude-opus-5-5", 1_000_000, 128_000)
    : path.startsWith("/v1/models/") ? modelInfo("claude-older", 200_000, 32_000, false)
    : claude("claude-opus-5-5", [{ type: "text", text: "hello" }]));
  try {
    const current = await anthropic("claude-opus-5-5");
    assert.equal(current.window, 1_000_000);
    assert.deepEqual((await current.call(request(hi))).content, [{ type: "text", text: "hello" }]);
    const sent = server.got.at(-1)!.body;
    assert.equal(sent.max_tokens, 64_000);
    assert.deepEqual(sent.thinking, { type: "adaptive", display: "summarized", block_binding: { prefix_mismatch_behavior: "drop_block" } });
    assert.deepEqual(sent.output_config, { effort: "high" });
    assert.equal(sent.fallbacks, "default", "the model has fallback models");
    assert.match(String(server.got.at(-1)!.headers["anthropic-beta"]), /server-side-fallback-2026-07-01/);
    assert.match(String(server.got[0].headers["anthropic-beta"]), /server-side-fallback/, "asked for, to list them");

    const older = await anthropic("claude-older");
    assert.equal(older.window, 200_000);
    await older.call(request(hi));
    const sentOlder = server.got.at(-1)!.body;
    assert.equal(sentOlder.max_tokens, 32_000);
    assert.deepEqual([sentOlder.thinking, sentOlder.output_config, sentOlder.fallbacks], [undefined, undefined, undefined]);
  } finally {
    server.close();
  }
});

test("anthropic: without the Models API (a proxy, say), ch assumes a current model", async () => {
  const server = await anthropicApi((path) => path.startsWith("/v1/models/")
    ? json({ type: "error", error: { type: "not_found_error", message: "no" } }, 404)
    : claude("x", [{ type: "text", text: "ok" }]));
  try {
    const model = await anthropic("gateway-alias");
    assert.equal(model.window, 1_000_000);
    await model.call(request(hi));
    assert.equal(server.got.at(-1)!.body.thinking.type, "adaptive");
  } finally {
    server.close();
  }
});

test("anthropic: after a fallback, the declined part's thinking and calls are dropped, and the fallback block stays", async () => {
  const fallback = { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-4-8" }, trigger: { type: "refusal" } };
  const server = await anthropicApi((path) => path.startsWith("/v1/models/") ? modelInfo("claude-opus-5-5", 1_000_000, 128_000)
    : claude("claude-opus-4-8", [
      { type: "thinking", thinking: "a", signature: "sa" }, { type: "tool_use", id: "t1", name: "bash", input: { command: "rm -rf x" } },
      { type: "text", text: "partial" }, fallback,
      { type: "thinking", thinking: "b", signature: "sb" }, { type: "text", text: "final" },
      { type: "tool_use", id: "t2", name: "bash", input: { command: "ls" } },
    ], "tool_use"));
  try {
    const model = await anthropic("claude-opus-5-5");
    const reply = await model.call(request(hi));
    assert.equal(reply.stop, "tool_use");
    assert.deepEqual(reply.content.map((p) => (p.type === "tool_call" ? p.id : p.type === "text" ? p.text : (p as any).raw.type)),
      ["partial", "fallback", "thinking", "final", "t2"]);
    await model.call(request([...hi, { role: "assistant", content: reply.content },
      { role: "user", content: [{ type: "tool_result", id: "t2", output: "ok" }] }]));
    assert.deepEqual(server.got.at(-1)!.body.messages[1].content.map((b: any) => b.type),
      ["text", "fallback", "thinking", "text", "tool_use"]);
  } finally {
    server.close();
  }
});

test("anthropic: if the API rejects fallbacks, they're left out from then on; no tools means no tools field", async () => {
  let calls = 0;
  const server = await anthropicApi((path) => path.startsWith("/v1/models/") ? modelInfo("claude-opus-5-5", 1_000_000, 128_000)
    : ++calls === 1 ? json({ type: "error", error: { type: "invalid_request_error", message: "fallbacks: not available" } }, 400)
    : claude("claude-opus-5-5", [{ type: "text", text: "ok" }]));
  try {
    const model = await anthropic("claude-opus-5-5");
    assert.deepEqual((await model.call({ ...request(hi), tools: [] })).content, [{ type: "text", text: "ok" }]);
    await model.call(request(hi));
    const [, first, second, third] = server.got;
    assert.equal(first.body.fallbacks, "default");
    assert.deepEqual([second.body.fallbacks, second.body.tools], [undefined, undefined]);
    assert.doesNotMatch(String(second.headers["anthropic-beta"]), /fallback/);
    assert.deepEqual([third.body.fallbacks, third.body.tools.length], [undefined, 1]);
  } finally {
    server.close();
  }
});

test("anthropic: a 400 or 413 is Rejected, so ch can undo an edit or summarize", async () => {
  let status = 400;
  const server = await anthropicApi((path) => path.startsWith("/v1/models/") ? modelInfo("claude-opus-5-5", 1_000_000, 128_000)
    : json({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, status));
  try {
    const model = await anthropic("claude-opus-5-5");
    await assert.rejects(model.call(request(hi)), Rejected);
    status = 413;
    await assert.rejects(model.call(request(hi)), Rejected);
  } finally {
    server.close();
  }
});

// ---- OpenAI-compatible -----------------------------------------------------------------------------------------
const chunks = (...cs: object[]) => sse([...cs.map((c) => `data: ${JSON.stringify(c)}\n\n`), "data: [DONE]\n\n"]);
const delta = (d: object, finish: string | null = null) =>
  ({ id: "x", object: "chat.completion.chunk", model: "m", choices: [{ index: 0, delta: d, finish_reason: finish }] });

async function openaiApi(answers: Answer[]) {
  const server = await api(() => answers.shift()!);
  process.env.CH_BASE_URL = `${server.url}/v1`;
  process.env.CH_API_KEY = "test";
  return server;
}

test("openai: calls without an index or an id still come out as separate calls, each with an id", async () => {
  const server = await openaiApi([
    chunks(delta({ tool_calls: [{ id: "a", type: "function", function: { name: "bash", arguments: '{"command":"ls"}' } }] }),
      delta({ tool_calls: [{ id: "b", type: "function", function: { name: "bash", arguments: '{"command":"pwd"}' } }] }, "tool_calls")),
    chunks(delta({ tool_calls: [{ index: 0, function: { name: "bash", arguments: '{"command":' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] }, "tool_calls")),
  ]);
  try {
    const model = openai("m");
    const one = await model.call(request(hi));
    assert.equal(one.stop, "tool_use");
    assert.deepEqual(one.content.map((p) => p.type === "tool_call" && [p.id, p.input.command]), [["a", "ls"], ["b", "pwd"]]);
    const [call] = (await model.call(request(hi))).content;
    assert.ok(call.type === "tool_call" && call.id.startsWith("call_") && call.input.command === "x");
  } finally {
    server.close();
  }
});

test("openai: a reply cut off mid-call is max_tokens, so the call won't run", async () => {
  const server = await openaiApi([chunks(delta({ tool_calls: [{ index: 0, id: "a", function: { name: "bash", arguments: '{"comm' } }] }, "length"))]);
  try {
    const reply = await openai("m").call(request(hi));
    assert.equal(reply.stop, "max_tokens");
    assert.deepEqual(reply.content, [{ type: "tool_call", id: "a", name: "bash", input: { _unparsed: '{"comm' } }]);
  } finally {
    server.close();
  }
});

test("openai: what's sent back, and a 400 is Rejected", async () => {
  const server = await openaiApi([chunks(delta({ content: "ok" }, "stop")), json({ error: { message: "bad" } }, 400)]);
  try {
    const model = openai("m");
    const reply = await model.call(request([...hi, { role: "assistant", content: [] }, { role: "user", content: [{ type: "text", text: "go" }] },
      { role: "assistant", content: [{ type: "tool_call", id: "c1", name: "bash", input: { command: "ls" } }] },
      { role: "user", content: [{ type: "tool_result", id: "c1", output: "files" }, { type: "text", text: "note" }] }]));
    assert.deepEqual(reply.content, [{ type: "text", text: "ok" }]);
    assert.deepEqual(server.got[0].body.messages.map((m: any) => [m.role, m.content]), [
      ["system", "sys"], ["user", [{ type: "text", text: "hi" }]], ["assistant", ""], ["user", [{ type: "text", text: "go" }]],
      ["assistant", null], ["tool", "files"], ["user", [{ type: "text", text: "note" }]],
    ]);
    await assert.rejects(model.call(request(hi)), Rejected);
  } finally {
    server.close();
  }
});

test("openai: reasoning is kept, and goes back only to the model that wrote it, in its own field", async () => {
  const server = await openaiApi([
    chunks(delta({ reasoning_content: "let me " }), delta({ reasoning_content: "think" }), delta({ content: "ok" }, "stop")),
    chunks(delta({ content: "a" }, "stop")), chunks(delta({ content: "b" }, "stop")),
  ]);
  try {
    const reply = await openai("m").call(request(hi));
    assert.deepEqual(reply.content, [
      { type: "thinking", text: "let me think", provider: "openai", raw: { field: "reasoning_content", model: "m" } },
      { type: "text", text: "ok" },
    ]);
    const later = [...hi, { role: "assistant" as const, content: reply.content }, { role: "user" as const, content: [{ type: "text" as const, text: "go" }] }];
    await openai("m").call({ ...request(later), tools: [] });
    await openai("other").call(request(later));
    assert.equal(server.got[1].body.messages[2].reasoning_content, "let me think");
    assert.equal(server.got[1].body.tools, undefined, "an empty tools list is left out: servers reject it");
    assert.equal(server.got[2].body.messages[2].reasoning_content, undefined);
  } finally {
    server.close();
  }
});

// ---- Keys saved by `ch login` ----------------------------------------------------------------------------------
const { AUTH } = await import("../src/auth.ts");
const saveKeys = (keys: Record<string, string>) => {
  fs.mkdirSync(path.dirname(AUTH), { recursive: true });
  fs.writeFileSync(AUTH, JSON.stringify({ keys }));
};

test("keys: a key saved by ch login is used, and the environment's wins over it", async () => {
  saveKeys({ anthropic: "saved" });
  const server = await anthropicApi(() => modelInfo("claude-opus-5-5", 1_000_000, 128_000));
  try {
    delete process.env.ANTHROPIC_API_KEY;
    await anthropic("claude-opus-5-5");
    assert.equal(server.got.at(-1)!.headers.authorization, "Bearer saved");
    process.env.ANTHROPIC_API_KEY = "env";
    await anthropic("claude-opus-5-5");
    assert.equal(server.got.at(-1)!.headers.authorization, "Bearer env");
  } finally {
    server.close();
    fs.rmSync(AUTH);
  }
});

test("keys: OpenAI's keys go only to OpenAI, never to another server", async () => {
  saveKeys({ openai: "saved-openai" });
  const server = await openaiApi([chunks(delta({ content: "a" }, "stop")), chunks(delta({ content: "b" }, "stop"))]);
  try {
    delete process.env.CH_API_KEY;
    process.env.OPENAI_API_KEY = "env-openai";
    await openai("m").call(request(hi));
    assert.equal(server.got.at(-1)!.headers.authorization, "Bearer none");
    process.env.CH_API_KEY = "for-this-server";
    await openai("m").call(request(hi));
    assert.equal(server.got.at(-1)!.headers.authorization, "Bearer for-this-server");
  } finally {
    server.close();
    fs.rmSync(AUTH);
    delete process.env.OPENAI_API_KEY;
  }
});
