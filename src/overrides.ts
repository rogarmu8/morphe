// Overrides: a file with the same name as one of morphe's files replaces it. There are two layers of them:
//
//   <project>/.morphe/   the project's, for whoever runs morphe there (if trusted: see trust.ts)
//   ~/.morphe/           yours, for every project
//
// e.g. .morphe/tools.ts or ~/.morphe/tools.ts replaces src/tools.ts, and providers/gateway.ts adds a provider. The topmost
// version wins: the project's, then yours, then morphe's own. A module resolve hook makes that happen:
// - an import of a replaceable file, from anywhere, gets the topmost version;
// - `morphe/<file>` in an override gets the version it replaces (the next one down), so overrides can build on each
//   other: a project's tools.ts imports morphe/tools.ts and gets yours, which imports morphe/tools.ts and gets morphe's own;
// - a relative import of a file the override's folder doesn't have gets morphe's file, so a copied file keeps working;
// - a package the override's folder doesn't have comes from morphe's node_modules.
// main.ts installs this before loading the rest of morphe, so every import sees the right version.
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The files that can be replaced. Not connector.ts (the contract everything shares), sessions.ts (shared by all
// projects), or main.ts, overrides.ts and trust.ts (they decide what gets loaded).
const REPLACEABLE = /^(cli|config|context|loop|prompt|skills|tools|providers\/[\w-]+)\.ts$/;
const SRC = path.dirname(fileURLToPath(import.meta.url));
// Topmost first; morphe's own src/ is under them all. real: the folder's real path, which is how Node names the files in it
// when ~/.morphe (or .morphe) is a link to another folder (a dotfiles repository, say).
const layers: { dir: string; real: string; files: string[] }[] = [];

// The files in `dir` that replace one of morphe's, as paths relative to it: "tools.ts", "providers/gateway.ts".
export function replacements(dir: string): string[] {
  return [".", "providers"].flatMap((sub) => {
    try { return fs.readdirSync(path.join(dir, sub)).map((f) => path.posix.join(sub, f)); } catch { return []; }
  }).filter((f) => REPLACEABLE.test(f)).sort();
}

// root: the project's root folder (see trust.ts); project: whether its layer is used (trust.ts decides);
// skip: folders left out because they failed to load (see main.ts).
export function install(root: string, project: boolean, skip: string[] = []) {
  for (const dir of [...(project ? [path.join(root, ".morphe")] : []), path.join(os.homedir(), ".morphe")]) {
    if (skip.includes(dir)) continue;
    const files = replacements(dir);
    if (files.length) layers.push({ dir, real: fs.realpathSync(dir), files });
  }
  if (layers.length) registerHooks({ resolve });
}

// The folder an error comes from: the one its message or stack names (an override that no longer loads, say after an
// upgrade of morphe). Else, when it names none, the topmost one.
export function culprit(e: unknown): string | undefined {
  const text = `${(e as any)?.message ?? ""}\n${(e as any)?.stack ?? ""}`;
  const named = layers.find((l) => [l.dir, l.real].some((d) => text.includes(d + path.sep) || text.includes(pathToFileURL(d).href + "/")));
  return (named ?? layers[0])?.dir;
}

// The files replaced, for the banner: .morphe/tools.ts (the project's), ~/.morphe/tools.ts (yours).
export const active = () => layers.flatMap((l) => l.files.map((f) => {
  const file = path.join(l.dir, f), home = os.homedir();
  return file.startsWith(process.cwd() + path.sep) ? path.relative(process.cwd(), file)
    : file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file;
}));

function resolve(specifier: string, context: any, nextResolve: (specifier: string, context?: any) => any) {
  const next = (s: string, c: any) => asModule(nextResolve(s, c));
  const parent = context.parentURL?.startsWith("file:") ? fileURLToPath(context.parentURL) : "";
  const at = layers.findIndex((l) => parent.startsWith(l.real + path.sep)); // the importer's layer; -1: morphe's own
  const url = (file: string) => pathToFileURL(file).href;
  if (specifier.startsWith("morphe/")) return next(url(version(specifier.slice("morphe/".length), at + 1)), context);
  if (specifier.startsWith(".") && parent) {
    const root = at < 0 ? SRC : layers[at].real, target = path.resolve(path.dirname(parent), specifier);
    const rel = path.relative(root, target).split(path.sep).join("/");
    if (REPLACEABLE.test(rel)) return next(url(version(rel, 0)), context);
    if (at >= 0 && !rel.startsWith("..") && !fs.existsSync(target)) return next(url(path.join(SRC, rel)), context);
  }
  try { return next(specifier, context); }
  catch (e) { if (at < 0) throw e; return next(specifier, { ...context, parentURL: import.meta.url }); }
}

// The .ts files in a layer are ES modules, whatever a package.json above them says (npm init writes "commonjs").
function asModule(resolved: { url: string; format?: string }) {
  const file = resolved.url.startsWith("file:") ? fileURLToPath(resolved.url) : "";
  const ours = file.endsWith(".ts") && layers.some((l) => file.startsWith(l.real + path.sep));
  return ours ? { ...resolved, format: "module-typescript" } : resolved;
}

// The version of a file from layer `from` down: the first layer that has it, else morphe's own.
function version(rel: string, from: number) {
  return path.join(layers.slice(from).find((l) => l.files.includes(rel))?.real ?? SRC, rel);
}
