#!/usr/bin/env -S node --no-warnings
// The `ch` command. Node runs ch's .ts files as they are, except inside a node_modules folder, which is where
// `npm install -g` puts them: there it refuses. So when ch is installed that way, this hook strips the types from
// ch's own files itself, with the same function Node uses. Run from a clone, it does nothing.
import fs from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fs.realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
if (ROOT.split(path.sep).includes("node_modules")) registerHooks({
  load(url, context, nextLoad) {
    const file = url.startsWith("file:") ? fileURLToPath(url) : "";
    if (!file.endsWith(".ts") || !file.startsWith(ROOT + path.sep)) return nextLoad(url, context);
    const source = stripTypeScriptTypes(fs.readFileSync(file, "utf8"), { sourceUrl: url });
    return { format: "module", source, shortCircuit: true };
  },
});
await import("../src/main.ts");
