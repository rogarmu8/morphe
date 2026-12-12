// The model abstraction. morphe speaks one message format; a connector translates it to and from one provider's API.
// A provider is a file providers/<name>.ts (morphe's own, or yours in ~/.morphe/ or a project's .morphe/: see overrides.ts)
// whose default export turns a model id into a Connector. MORPHE_MODEL=<name>/<model id> picks it.

// ---- the message format (also what the model sees and edits in transcript.json) -----------------------------
export type Part =
  | { type: "text"; text: string }
  | { type: "image"; mime: string; data: string } // data is base64
  | { type: "thinking"; text: string; provider?: string; raw?: unknown } // raw: the provider's own block, sent back only to it
  | { type: "tool_call"; id: string; name: string; input: any }
  | { type: "tool_result"; id: string; output: string };

export type Message = { role: "user" | "assistant"; content: Part[] };

// The string fields each kind of part needs.
const FIELDS = new Map(Object.entries({
  text: ["text"], image: ["mime", "data"], thinking: ["text"], tool_call: ["id", "name"], tool_result: ["id", "output"],
}));

// Why `x` isn't a transcript, or "" if it is one. morphe checks every edit of the transcript with it before adopting it.
export function invalid(x: unknown): string {
  if (!Array.isArray(x)) return "it isn't a JSON array of messages";
  for (const [i, m] of x.entries()) {
    if (m?.role !== "user" && m?.role !== "assistant") return `message ${i}: role must be "user" or "assistant"`;
    if (!Array.isArray(m.content)) return `message ${i}: content must be an array of parts`;
    for (const p of m.content) {
      const fields = FIELDS.get(p?.type);
      if (!fields) return `message ${i}: ${JSON.stringify(p?.type)} isn't a part type`;
      const bad = fields.find((f) => typeof p[f] !== "string");
      if (bad) return `message ${i}: a ${p.type} part needs a string "${bad}"`;
    }
  }
  return "";
}

export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> }; // JSON Schema

// ---- what a connector does ---------------------------------------------------------------------------------
export type Request = {
  system: string;
  messages: Message[]; // user and assistant in turn, user first
  tools: ToolSpec[]; // none for the summary request
  signal: AbortSignal;
  onText(delta: string): void; // the reply's text as it comes (all at once is fine): it's how the user sees it
  onThinking(delta: string): void;
};

export type Reply = {
  model: string; // the model that actually answered
  content: Part[];
  stop: "end" | "tool_use" | "max_tokens" | "refusal"; // max_tokens: cut off at the output limit
  usage: { input: number; cacheRead: number; cacheWrite: number; output: number }; // input excludes cached tokens
};

export interface Connector {
  name: string; // e.g. "anthropic/claude-opus-5-5"
  window: number; // the model's context window, in tokens
  call(req: Request): Promise<Reply>;
}

// Thrown by a connector when the API rejects the request itself (HTTP 400 or 413), so morphe can undo a transcript edit
// or, if the context no longer fits, summarize it. Other errors are thrown as they are, with the HTTP status in
// `status` (as the SDKs do): morphe retries those that may pass (no status, 408, 429, 5xx) a few times.
export class Rejected extends Error {}

// ---- loading a provider -----------------------------------------------------------------------------------
// "anthropic/claude-opus-5-5" → providers/anthropic.ts, model claude-opus-5-5. Everything after the first "/" is the
// model id, so "openai/meta-llama/llama-4" works for routers.
export async function connect(spec: string): Promise<Connector> {
  const i = spec.indexOf("/");
  const [provider, model] = i < 0 ? [spec, ""] : [spec.slice(0, i), spec.slice(i + 1)];
  if (!/^[\w-]+$/.test(provider) || !model) throw new Error("MORPHE_MODEL must be <provider>/<model>, e.g. anthropic/claude-opus-5-5");
  let make: (model: string) => Connector | Promise<Connector>;
  try {
    make = (await import(`./providers/${provider}.ts`)).default;
  } catch (e: any) {
    const missing = String(e.message).replaceAll("\\", "/"); // Windows paths have backslashes
    if (e.code !== "ERR_MODULE_NOT_FOUND" || !missing.includes(`providers/${provider}.ts'`)) throw e;
    throw new Error(`no provider "${provider}": add providers/${provider}.ts to ~/.morphe/ (or to the project's .morphe/)`);
  }
  return make(model);
}
