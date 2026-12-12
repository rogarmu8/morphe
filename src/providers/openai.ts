// Connector for the OpenAI Chat Completions API, which most providers and local servers also speak (OpenRouter,
// Ollama, llama.cpp, vLLM, DeepSeek, Groq...). Point it elsewhere with MORPHE_BASE_URL.
// Credentials: MORPHE_API_KEY; for OpenAI itself also OPENAI_API_KEY, else the OpenAI key `morphe login` saved.
// providers/deepseek.ts and openrouter.ts use it with their own address, key and window.
import OpenAI from "openai";
import { stored } from "../auth.ts";
import { EFFORT } from "../config.ts";
import { type Connector, type Message, type Part, type Reply, Rejected } from "../connector.ts";

const STOP: Record<string, Reply["stop"]> = { tool_calls: "tool_use", length: "max_tokens", content_filter: "refusal" };

export type Options = { provider?: string; baseURL?: string; apiKey?: string; window?: number };

export default function openai(model: string, o: Options = {}): Connector {
  const baseURL = o.baseURL ?? process.env.MORPHE_BASE_URL;
  const client = new OpenAI({
    baseURL,
    // OpenAI's own keys go only to OpenAI: another server gets MORPHE_API_KEY (or its preset's key).
    apiKey: o.apiKey ?? process.env.MORPHE_API_KEY ?? (baseURL ? undefined : process.env.OPENAI_API_KEY ?? stored("openai")) ?? "none",
    maxRetries: 5,
  });

  return {
    name: `${o.provider ?? "openai"}/${model}`,
    window: o.window ?? 128_000, // the API doesn't say; set MORPHE_WINDOW for a model with another window
    async call({ system, messages, tools, signal, onText, onThinking }) {
      const params: any = {
        model,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: "system", content: system }, ...messages.flatMap((m) => toOpenAI(m, model))],
      };
      if (tools.length) params.tools = tools.map((t) => ({ type: "function", function: t })); // [] is rejected
      if (EFFORT) params.reasoning_effort = EFFORT; // only when set: not every server accepts it

      try {
        const stream = (await client.chat.completions.create(params, { signal })) as unknown as AsyncIterable<any>;
        let text = "", thinking = "", field = "", answeredBy = model, finish = "", usage: any = {};
        const calls: { id: string; name: string; args: string }[] = [];
        for await (const chunk of stream) {
          answeredBy = chunk.model || answeredBy;
          if (chunk.usage) usage = chunk.usage;
          const choice = chunk.choices?.[0];
          if (!choice) continue;
          const d = choice.delta ?? {};
          // Reasoning isn't standard: servers that show it send it in one of these fields, and some (DeepSeek's) want
          // it back in the same field, so it's kept, to go back to this model only.
          for (const f of ["reasoning_content", "reasoning"]) {
            if (typeof d[f] !== "string" || !d[f] || (field && field !== f)) continue;
            field = f;
            thinking += d[f];
            onThinking(d[f]);
          }
          if (d.content) { text += d.content; onText(d.content); }
          for (const tc of d.tool_calls ?? []) {
            const c = (calls[slot(tc, calls)] ??= { id: "", name: "", args: "" });
            c.id ||= tc.id ?? "";
            c.name += tc.function?.name ?? "";
            c.args += tc.function?.arguments ?? "";
          }
          if (choice.finish_reason) finish = choice.finish_reason;
        }
        // Only a finish_reason means the reply is whole: a stream that ends without one was cut (a proxy's timeout,
        // say), and its partial reply mustn't pass for the answer. The error is retried like a lost connection.
        if (!finish) throw new Error("the connection ended before the reply was complete");

        const content: Part[] = [];
        if (thinking) content.push({ type: "thinking", text: thinking, provider: "openai", raw: { field, model } });
        if (text) content.push({ type: "text", text });
        calls.forEach((c) => content.push({ type: "tool_call", id: c.id || `call_${crypto.randomUUID()}`, name: c.name,
          input: parseArgs(c.args) }));
        const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
        return {
          model: answeredBy,
          content,
          stop: STOP[finish] ?? (calls.length ? "tool_use" : "end"), // "length" means cut off, even mid-call
          usage: { input: (usage.prompt_tokens ?? 0) - cached, cacheRead: cached, cacheWrite: 0, output: usage.completion_tokens ?? 0 },
        };
      } catch (e) {
        throw e instanceof OpenAI.APIError && [400, 413, 422].includes(e.status ?? 0) ? new Rejected(e.message) : e;
      }
    },
  };
}

// Tool calls arrive in pieces, keyed by index. Some servers leave the index out: then a new id starts a new call,
// and a piece without one continues the last call.
function slot(tc: any, calls: { id: string }[]) {
  if (typeof tc.index === "number") return tc.index;
  const same = tc.id ? calls.findIndex((c) => c?.id === tc.id) : -1;
  return same >= 0 ? same : tc.id || !calls.length ? calls.length : calls.length - 1;
}

// One morphe message can become several Chat Completions messages: tool results are separate "tool" messages and
// must come right after the assistant message that called them. Reasoning goes back only to the model that wrote it.
function toOpenAI(m: Message, model: string): any[] {
  if (m.role === "assistant") {
    const text = m.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
    const calls = m.content.flatMap((p) =>
      p.type === "tool_call" ? [{ id: p.id, type: "function", function: { name: p.name, arguments: JSON.stringify(p.input) } }] : []);
    const out: any = calls.length ? { role: "assistant", content: text || null, tool_calls: calls } : { role: "assistant", content: text };
    for (const p of m.content) {
      const raw: any = p.type === "thinking" && p.provider === "openai" && p.raw;
      if (p.type === "thinking" && raw?.model === model && typeof raw.field === "string") out[raw.field] = p.text;
    }
    return [out];
  }
  const out: any[] = m.content.flatMap((p) => (p.type === "tool_result" ? [{ role: "tool", tool_call_id: p.id, content: p.output }] : []));
  const rest = m.content.flatMap((p): any[] => {
    if (p.type === "text") return [{ type: "text", text: p.text }];
    if (p.type === "image") return [{ type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}` } }];
    return [];
  });
  if (rest.length) out.push({ role: "user", content: rest });
  return out;
}

function parseArgs(s: string) {
  try {
    const v = JSON.parse(s || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {}
  return { _unparsed: s }; // the tool says what's wrong
}
