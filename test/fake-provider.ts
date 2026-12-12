// A scripted model. The end-to-end tests install it as your own provider (~/.morphe/providers/fake.ts), which also
// tests that mechanism. The model id is the script:
//   fake/echo            replies with what the user said last
//   fake/tools           replies with the names of the tools it was given
//   fake/prompt          replies with the system prompt
//   fake/bash:<command>  calls bash with <command>, then replies with its result
import type { Connector, Part } from "../src/connector.ts";

export default function fake(model: string): Connector {
  return {
    name: `fake/${model}`,
    window: 100_000,
    async call({ system, messages, tools, onText }) {
      const last = messages.at(-1)!.content;
      const result = last.find((p) => p.type === "tool_result");
      const said = last.flatMap((p) => (p.type === "text" && !p.text.startsWith("[morphe] ") ? [p.text] : [])).join("\n");
      const content: Part[] = model.startsWith("bash:") && !result
        ? [{ type: "tool_call", id: `call${messages.length}`, name: "bash", input: { command: model.slice(5) } }]
        : [{ type: "text", text: model === "tools" ? tools.map((t) => t.name).join(",") : model === "prompt" ? system
          : result?.type === "tool_result" ? result.output : said }];
      if (content[0].type === "text") onText(content[0].text);
      return { model, content, stop: content[0].type === "tool_call" ? "tool_use" : "end",
        usage: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5 } };
    },
  };
}
