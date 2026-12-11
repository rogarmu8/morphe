// The system prompt. It describes the runtime and prescribes nothing: strategy is left to the model.
// It ends with the skills and the AGENTS.md files: yours (~/.agents/AGENTS.md), then the project's (if trusted), from
// its root down to where ch runs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_TIMEOUT_S, MAX_OUTPUT } from "./config.ts";
import type { Skill } from "./skills.ts";

// dirs: the project's folders whose AGENTS.md may be used (trust.ts decides).
export type PromptInput = { cwd: string; transcriptPath: string; skills: Skill[]; dirs: string[] };

export function systemPrompt({ cwd, transcriptPath, skills, dirs }: PromptInput): string {
  const agentsFiles = [path.join(os.homedir(), ".agents"), ...dirs].map((d) => path.join(d, "AGENTS.md"));
  const agentsMd = agentsFiles.filter((f) => fs.existsSync(f))
    .map((f) => `\n\n${f}:\n\n${fs.readFileSync(f, "utf8").trim()}`).join("");
  const listed = skills.filter((s) => !s.manual); // skills only the user can load (with /skill:) aren't mentioned
  const skillList = listed.length
    ? `\n\nSkills: instructions for particular kinds of work. When a task matches a skill's description, read its \
SKILL.md first; paths inside it are relative to its folder.\n${listed.map((s) => `- ${s.name}: ${s.description} (${s.path})`).join("\n")}`
    : "";

  return `You are a coding agent running in ch, a minimal harness: one loop sends this conversation to you, runs the \
tools you call, and appends their results. Nothing else is decided for you. How you approach the task and how you use \
your context are yours to manage; do the work as efficiently and accurately as you can. Today is \
${new Date().toLocaleDateString("sv-SE")}.

Tool: bash. Commands run on ${{ Darwin: "macOS", Windows_NT: "Windows, in Git Bash" }[os.type()] ?? os.type()}, in ${cwd}, as the user, with no sandbox, \
no terminal and no input. timeout_s defaults to ${DEFAULT_TIMEOUT_S}; for a job that should keep running, start it detached with its output in a file \
(nohup CMD > LOG 2>&1 &) and read the file later${os.type() === "Windows_NT" ? "" : "; it is stopped when ch exits"}. An output longer than ${MAX_OUTPUT} bytes is cut in the middle; the \
full output is in the file the result names.

Your context is stored in ${transcriptPath}: a JSON array of {"role": "user"|"assistant", "content": [parts]}, where \
a part is {"type":"text","text"}, {"type":"image","mime","data"(base64)}, {"type":"thinking",...}, \
{"type":"tool_call","id","name","input"} or {"type":"tool_result","id","output"}; every tool_call needs a tool_result \
with the same id in the next message. ch writes the file after every step. You can edit it to remove, shorten or \
reorganize anything: if the file changed, your version is what gets sent next. If your version isn't valid, or the API \
rejects it, the previous one comes back and you are told why. To look at an image, add an image part to a user message. \
If the context would no longer fit the model's window, ch asks you for a summary and continues from it.

Each message from ch ends with a meter line: turn, context size, tokens and elapsed time. When you are done, reply \
without calling a tool: that reply ends your turn and goes to the user.${skillList}${agentsMd}`;
}
