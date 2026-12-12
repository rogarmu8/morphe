// Connector for the Anthropic Messages API. Credentials: ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN), else the key
// `morphe login` saved, else the `ant auth login` sign-in, which the SDK finds by itself.
import Anthropic from "@anthropic-ai/sdk";
import { stored } from "../auth.ts";
import { EFFORT } from "../config.ts";
import { type Connector, type Message, type Part, type Reply, Rejected } from "../connector.ts";

const STOP: Record<string, Reply["stop"]> = {
  tool_use: "tool_use", max_tokens: "max_tokens", model_context_window_exceeded: "max_tokens", refusal: "refusal",
};
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export default async function anthropic(model: string): Promise<Connector> {
  const env = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
  const client = new Anthropic({ apiKey: env ? undefined : stored("anthropic"), maxRetries: 5 });
  // What the model supports, from the Models API. If that can't be reached (through a proxy, say), morphe assumes a
  // current model; set MORPHE_WINDOW if its window isn't 1M tokens.
  const info: any = await client.models.retrieve(model, {},
    { maxRetries: 0, timeout: 10_000, headers: { "anthropic-beta": FALLBACK_BETA } }).catch(() => null);
  const caps = info?.capabilities;
  // A refused request is retried on a fallback model, within the same request, when the model has fallback models
  // (the Models API lists them when asked with the beta). Should the API reject that, morphe stops asking for it.
  let fallbacks = info?.allowed_fallback_models?.length > 0;

  const connector: Connector = {
    name: `anthropic/${model}`,
    window: info?.max_input_tokens ?? 1_000_000,
    async call(req) {
      const { system, messages, tools, signal, onText, onThinking } = req;
      // Fields newer than the SDK's types are sent as-is (hence `any`).
      const params: any = {
        model,
        max_tokens: Math.min(64_000, info?.max_tokens ?? 64_000),
        system,
        messages: messages.map(toAnthropic),
        cache_control: { type: "ephemeral" }, // cache the conversation prefix between calls
        betas: ["thinking-binding-controls-2026-08-01", ...(fallbacks ? [FALLBACK_BETA] : [])],
      };
      if (tools.length) params.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
      // An edited transcript invalidates the thinking after the edit: those blocks are dropped rather than rejected.
      if (caps?.thinking?.types?.adaptive?.supported ?? true)
        params.thinking = { type: "adaptive", display: "summarized", block_binding: { prefix_mismatch_behavior: "drop_block" } };
      if (caps?.effort?.supported ?? true) params.output_config = { effort: EFFORT ?? "high" };
      if (fallbacks) params.fallbacks = "default";

      try {
        const stream = client.beta.messages.stream(params, { signal });
        stream.on("thinking", onThinking);
        stream.on("text", onText);
        const m: any = await stream.finalMessage();
        // When a fallback model took over mid-reply, the API wants the declined part's thinking and tool calls left
        // out (so they never run), and the fallback block kept where it was.
        const cut = m.content.findLastIndex((b: any) => b.type === "fallback");
        return {
          model: m.model,
          content: m.content.flatMap((b: any, i: number) => (i < cut && b.type !== "text" ? [] : fromAnthropic(b))),
          stop: STOP[m.stop_reason ?? ""] ?? "end",
          usage: {
            input: m.usage.input_tokens,
            cacheRead: m.usage.cache_read_input_tokens ?? 0,
            cacheWrite: m.usage.cache_creation_input_tokens ?? 0,
            output: m.usage.output_tokens,
          },
        };
      } catch (e) {
        if (!(e instanceof Anthropic.APIError && (e.status === 400 || e.status === 413))) throw e;
        if (fallbacks && /fallback/i.test(e.message)) { fallbacks = false; return connector.call(req); }
        throw new Rejected(e.message);
      }
    },
  };
  return connector;
}

function toAnthropic(m: Message): any {
  return {
    role: m.role,
    content: m.content.flatMap((p: Part): any => {
      switch (p.type) {
        case "text": return p.text ? { type: "text", text: p.text } : []; // the API rejects empty text
        case "image": return { type: "image", source: { type: "base64", media_type: p.mime, data: p.data } };
        case "thinking": return p.provider === "anthropic" && p.raw ? p.raw : []; // other providers' can't be replayed
        case "tool_call": return { type: "tool_use", id: p.id, name: p.name, input: p.input };
        case "tool_result": return { type: "tool_result", tool_use_id: p.id, content: p.output };
      }
    }),
  };
}

function fromAnthropic(b: any): Part[] {
  switch (b.type) {
    case "text": return [{ type: "text", text: b.text }];
    case "thinking": return [{ type: "thinking", text: b.thinking ?? "", provider: "anthropic", raw: b }];
    case "redacted_thinking": return [{ type: "thinking", text: "", provider: "anthropic", raw: b }];
    case "fallback": // where another model took over; kept for the API, which checks the thinking around it
      return [{ type: "thinking", text: `[${b.from?.model} declined; ${b.to?.model} took over]`, provider: "anthropic", raw: b }];
    case "tool_use": return [{ type: "tool_call", id: b.id, name: b.name, input: b.input }];
    default: return []; // block types morphe doesn't use
  }
}
