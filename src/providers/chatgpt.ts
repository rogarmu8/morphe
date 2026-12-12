// Your ChatGPT plan, through Sign in with ChatGPT (`morphe login`, OpenAI, in the browser). It's the Responses API at
// api.openai.com with the sign-in's token, on OpenAI's terms for this: store false and stream true, the whole
// history every time, the system prompt as `instructions`, and no sampling or output-limit settings. Models: the ones
// `morphe login` lists, e.g. MORPHE_MODEL=chatgpt/<model>.
import OpenAI from "openai";
import { chatgptToken, OPENAI } from "../auth.ts";
import { EFFORT } from "../config.ts";
import { type Connector, type Message, type Part, Rejected } from "../connector.ts";

export default function chatgpt(model: string): Connector {
  return {
    name: `chatgpt/${model}`,
    window: 128_000, // the API doesn't say; set MORPHE_WINDOW for a model with another window
    async call({ system, messages, tools, signal, onText, onThinking }) {
      const params: any = { model, instructions: system, input: messages.flatMap(toResponses), store: false, stream: true };
      if (tools.length) params.tools = tools.map((t) => ({ type: "function", strict: false, ...t }));
      if (EFFORT) params.reasoning = { effort: EFFORT };
      try {
        // No retries here: morphe retries what may pass (loop.ts), and a usage limit isn't that.
        const client = new OpenAI({ apiKey: await chatgptToken(), baseURL: OPENAI.api, organization: null, project: null,
          maxRetries: 0 });
        const stream = (await client.responses.create(params, { signal })) as unknown as AsyncIterable<any>;
        let done: any;
        for await (const ev of stream) {
          if (ev.type === "response.output_text.delta") onText(ev.delta);
          else if (ev.type === "response.reasoning_summary_text.delta") onThinking(ev.delta);
          else if (ev.type === "response.completed" || ev.type === "response.incomplete") done = ev.response;
          else if (ev.type === "response.failed" || ev.type === "error") throw failure(ev.response?.error ?? ev);
        }
        // Only response.completed (or .incomplete) means the reply is whole.
        if (!done) throw new Error("the connection ended before the reply was complete");

        const content: Part[] = [];
        let refused = false;
        for (const item of done.output ?? []) {
          if (item.type === "message") {
            const text = (item.content ?? []).flatMap((c: any) => (c.type === "output_text" ? [c.text] : [])).join("");
            refused ||= (item.content ?? []).some((c: any) => c.type === "refusal");
            if (text) content.push({ type: "text", text });
          } else if (item.type === "function_call") {
            content.push({ type: "tool_call", id: item.call_id, name: item.name, input: parseArgs(item.arguments) });
          }
        }
        const why = done.incomplete_details?.reason, u = done.usage ?? {}, cached = u.input_tokens_details?.cached_tokens ?? 0;
        return {
          model: done.model ?? model,
          content,
          stop: why === "max_output_tokens" ? "max_tokens" : why === "content_filter" || refused ? "refusal"
            : content.some((p) => p.type === "tool_call") ? "tool_use" : "end",
          usage: { input: (u.input_tokens ?? 0) - cached, cacheRead: cached, cacheWrite: 0, output: u.output_tokens ?? 0 },
        };
      } catch (e) {
        throw failure(e);
      }
    },
  };
}

// OpenAI's errors for plan usage, as morphe's: a plain message for what retrying won't fix, Rejected for a request the
// API refused (morphe may undo an edit or summarize), and the rest as they are, to be retried if they may pass.
function failure(e: any): Error {
  if (e instanceof Rejected) return e;
  const code = e?.code ?? e?.error?.code ?? "";
  if (code === "subscription_sharing_usage_limit_exceeded") {
    return new Error("your ChatGPT plan's usage limit is reached: see https://chatgpt.com/settings/usage");
  }
  if (code === "subscription_sharing_user_not_eligible") return new Error("this ChatGPT account can't use its plan in apps like morphe");
  if (code === "subscription_sharing_invalid_user") return new Error("OpenAI didn't accept the ChatGPT sign-in: run morphe login again");
  if (/^subscription_sharing_(usage|user)_unavailable$/.test(code)) {
    return Object.assign(new Error(`ChatGPT plan usage is unavailable for now (${code})`), { status: 503 });
  }
  if (e instanceof OpenAI.APIError && [400, 413, 422].includes(e.status ?? 0)) return new Rejected(e.message);
  return e instanceof Error ? e : new Error(e?.message ?? JSON.stringify(e));
}

// A morphe message as Responses API input items: tool results are their own items, and the reply's text and calls too.
function toResponses(m: Message): any[] {
  if (m.role === "assistant") {
    return m.content.flatMap((p): any[] =>
      p.type === "text" ? [{ role: "assistant", content: p.text }]
      : p.type === "tool_call" ? [{ type: "function_call", call_id: p.id, name: p.name, arguments: JSON.stringify(p.input) }]
      : []);
  }
  const out: any[] = m.content.flatMap((p) => (p.type === "tool_result" ? [{ type: "function_call_output", call_id: p.id, output: p.output }] : []));
  const rest = m.content.flatMap((p): any[] =>
    p.type === "text" ? [{ type: "input_text", text: p.text }]
    : p.type === "image" ? [{ type: "input_image", image_url: `data:${p.mime};base64,${p.data}` }] : []);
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
