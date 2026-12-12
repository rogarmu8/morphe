// Skills (the Agent Skills format: agentskills.io): a folder holding a SKILL.md that starts with frontmatter
//
//   ---
//   name: pdf-tools
//   description: Extract text and tables from PDFs. Use when reading or converting PDF files.
//   ---
//   ...instructions, which may refer to other files in the folder...
//
// As in pi, the system prompt lists each skill's name, description and path and nothing more; the model reads SKILL.md
// with bash when a task matches. `/skill:<name> [request]` loads one yourself. A skill whose frontmatter says
// `disable-model-invocation: true` is yours alone: it isn't listed, so only /skill: loads it.
// Skills live with the other files meant for the model, not in .morphe/ (which only configures the harness):
// morphe's own (skills/ next to src/, such as morph), then ~/.agents/skills/ (yours), then the project's (if trusted), from
// its root down to where morphe runs: on a name clash, the last one found wins.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// morphe's own skills, such as morph.
export const BUNDLED = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills");

export type Skill = { name: string; description: string; path: string; manual?: boolean }; // manual: only /skill: loads it

// dirs: the project's folders whose skills may be used (trust.ts decides).
export function findSkills(dirs: string[]): Skill[] {
  const roots = [BUNDLED, ...[os.homedir(), ...dirs].map((d) => path.join(d, ".agents", "skills"))];
  const byName = new Map<string, Skill>();
  for (const root of roots)
    for (const file of skillFiles(root)) {
      const skill = parse(file);
      if (skill) byName.set(skill.name, skill);
    }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)); // a stable order keeps the prompt cacheable
}

// "/skill:pdf-tools extract report.pdf" → the skill's instructions (without the frontmatter), then the request, as pi
// sends them. "/morph" is short for "/skill:morph". Other text is unchanged.
export function expandSkillCommand(text: string, skills: Skill[]): string {
  const m = text.match(/^\/(?:skill:(\S+)|(morph)(?=\s|$))\s*([\s\S]*)$/);
  if (!m) return text;
  const name = m[1] ?? m[2], request = m[3];
  const skill = skills.find((s) => s.name === name);
  if (!skill) return `${text}\n\n[morphe] there is no skill named ${name}`;
  const body = fs.readFileSync(skill.path, "utf8").replace(FRONTMATTER, "").trim();
  return `<skill name="${skill.name}" location="${skill.path}">\nReferences are relative to ${path.dirname(skill.path)}.` +
    `\n\n${body}\n</skill>${request ? `\n\n${request}` : ""}`;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

function parse(file: string): Skill | null {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  const front = text.match(FRONTMATTER)?.[1] ?? "";
  const description = field(front, "description");
  if (!description) return null; // the description is what the model goes by: without one, the skill is skipped
  return { name: field(front, "name") ?? path.basename(path.dirname(file)), description, path: file,
    manual: field(front, "disable-model-invocation")?.toLowerCase() === "true" };
}

// A frontmatter field's value: on its line, continued on indented lines, or in a YAML block (| or >).
function field(front: string, key: string): string | undefined {
  const m = front.match(new RegExp(`^${key}:[ \\t]*(.*)((?:\\r?\\n[ \\t]+.*)*)`, "m"));
  if (!m) return undefined;
  const value = /^[|>][+-]?$/.test(m[1].trim()) ? m[2] : m[1] + m[2];
  return value.replace(/\s+/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2") || undefined;
}

// The SKILL.md files under `dir`, a few levels down (following links; skipping hidden folders and node_modules). A
// folder with a SKILL.md is a skill: its own folders aren't searched for more.
function skillFiles(dir: string, depth = 4): string[] {
  const file = path.join(dir, "SKILL.md");
  if (fs.existsSync(file)) return [file];
  let entries: string[] = [];
  try { entries = fs.readdirSync(dir).sort(); } catch { return []; }
  return entries.flatMap((e) =>
    !depth || e === "node_modules" || e.startsWith(".") || !isDir(path.join(dir, e)) ? [] : skillFiles(path.join(dir, e), depth - 1));
}

function isDir(p: string) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
