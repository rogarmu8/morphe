// The context layer. The conversation lives in one file, transcript.json, that the model can edit with bash. morphe
// writes it after every change; before every model call it checks whether someone else changed it, and if so, that
// version becomes the context. That one rule is all of morphe's context management: the model decides the rest. (The
// exception is the last resort in loop.ts: a context that no longer fits is replaced by a summary.)
// Where the files live, the lock and the permanent record are in sessions.ts.
import fs from "node:fs";
import { invalid, type Message, type Part, type Reply } from "./connector.ts";
import { type Meta, openSession, readJson, record, type Session, writeAtomic } from "./sessions.ts";

export class Context {
  readonly session: Session;
  messages: Message[] = [];
  meta: Meta;
  private written = ""; // the transcript as morphe last wrote or read it; anything else on disk is an edit
  private undo: { before: Message[]; at: number } | null = null; // to restore an edit the API rejects
  private notes: string[] = []; // morphe's notes to the model, waiting for the next user message
  private added = 0; // characters appended since the last model call, for estimate()
  private tick = Date.now();

  window: number; // the model's context window, in tokens (it changes with the model: /model)

  // open: a session id, "latest" (the newest session in `cwd`), or undefined for a new session.
  constructor(cwd: string, open: string | undefined, window: number) {
    this.window = window;
    this.session = openSession(cwd, open);
    this.meta = { cwd, title: "", turn: 0, input: 0, cached: 0, output: 0, secs: 0, context: 0 };
    if (this.session.fresh) return; // nothing is written until something is said
    this.written = fs.readFileSync(this.session.transcript, "utf8");
    const messages = parse(this.written);
    if (typeof messages === "string")
      throw new Error(`${this.session.transcript} is damaged (${messages}): fix it by hand, or start a new session`);
    this.messages = messages;
    this.meta = { ...this.meta, ...readJson(this.session.meta) };
  }

  save() {
    this.written = JSON.stringify(this.messages, null, 1);
    writeAtomic(this.session.transcript, this.written);
    writeAtomic(this.session.meta, JSON.stringify(this.meta, null, 1));
  }

  // If transcript.json changed on disk, the edit becomes the context (and morphe remembers how to undo it). An edit that
  // isn't a valid transcript is refused: the file goes back to morphe's version, and the model is told why.
  adoptEdits() {
    let text;
    try { text = fs.readFileSync(this.session.transcript, "utf8"); } catch { return; } // not written yet, or deleted
    if (text === this.written) return;
    const edited = parse(text);
    if (typeof edited === "string") {
      this.note(`[morphe] your edit of ${this.session.transcript} was refused, so it's back to the previous version: ${edited}`);
      return this.save();
    }
    this.record({ type: "edit", ...splice(this.messages, edited) });
    this.undo = { before: this.messages, at: edited.length };
    this.messages = edited;
    this.written = text;
    this.meta.context = Math.round(size(edited) / 4); // a rough count until the next call measures it
    this.added = 0;
  }

  // The API rejected the context after an edit: go back to the version before the edit, keeping what came after it.
  // Returns false when there was no edit to undo (the rejection is then a real error).
  restore(error: string): boolean {
    if (!this.undo) return false;
    this.record({ type: "restore", error });
    this.messages = this.undo.before.concat(this.messages.slice(this.undo.at));
    this.undo = null;
    this.note(`[morphe] the API rejected your edit of the transcript, so the previous version is back: ${error}`);
    this.save();
    return true;
  }

  // The API accepted the context: the last edit is final.
  accepted() { this.undo = null; }

  // The first thing the user says is the session's title (the banner and `morphe -s` show it).
  remember(input: string) {
    this.meta.title ||= input.replace(/\s+/g, " ").trim().slice(0, 200);
  }

  // Results for the tool calls of a reply that never got them (morphe was stopped while they ran). The next user
  // message has to start with them, or the API would reject the conversation.
  unanswered(): Part[] {
    const last = this.messages.at(-1);
    if (last?.role !== "assistant") return [];
    return last.content.flatMap((p): Part[] =>
      p.type === "tool_call" ? [{ type: "tool_result", id: p.id, output: "[morphe] no result: morphe stopped before this finished" }] : []);
  }

  // Appends a user message: the parts, then any notes from morphe, then the meter line.
  user(parts: Part[]) {
    const notes = this.notes.splice(0).map((text): Part => ({ type: "text", text }));
    const message: Message = { role: "user", content: [...parts, ...notes, { type: "text", text: this.meterLine() }] };
    this.messages.push(message);
    this.added += size(message);
    this.record({ type: "message", message });
    this.save();
  }

  assistant(reply: Reply) {
    this.count(reply);
    const message: Message = { role: "assistant", content: reply.content };
    this.messages.push(message);
    this.record({ type: "message", message, model: reply.model, usage: reply.usage });
    this.save();
  }

  // A reply left out of the transcript (a refusal, an empty reply): its tokens are counted, and the record keeps it.
  skip(reply: Reply, why: string) {
    this.count(reply);
    this.record({ type: "skipped", why, message: { role: "assistant", content: reply.content }, model: reply.model, usage: reply.usage });
  }

  // A note from morphe to the model. It goes at the end of the last message if that one is the user's, so everything
  // before it (and the prompt cache) stays the same; otherwise it waits for the next user message.
  note(text: string) {
    this.record({ type: "note", text });
    const last = this.messages.at(-1);
    if (last?.role !== "user") return void this.notes.push(text);
    last.content.push({ type: "text", text });
    this.added += text.length;
    this.save();
  }

  // The last resort: the whole transcript is replaced by a summary the model wrote of it.
  replace(summary: string) {
    this.record({ type: "summary", replaced: this.messages.length, summary });
    this.messages = [];
    this.undo = null;
    this.meta.context = 0;
    this.added = 0;
    this.user([{ type: "text", text: `[morphe] Your context no longer fit, so morphe replaced the conversation with the summary you \
wrote of it:\n\n${summary}` }]);
  }

  // Tokens the next request will hold, roughly: the last measured context plus what was appended since.
  estimate() { return this.meta.context + Math.round(this.added / 4); }

  // Counts a reply's tokens into the meter.
  count({ usage: u }: Reply) {
    const m = this.meta;
    m.turn++;
    m.input += u.input + u.cacheRead + u.cacheWrite;
    m.cached += u.cacheRead;
    m.output += u.output;
    m.context = u.input + u.cacheRead + u.cacheWrite + u.output;
    this.added = 0;
  }

  startClock() { this.tick = Date.now(); }

  meterLine() {
    const m = this.meta, n = (x: number) => x.toLocaleString("en-US");
    m.secs += (Date.now() - this.tick) / 1000;
    this.tick = Date.now();
    return `[morphe] turn ${m.turn} | context ${n(m.context)} / ${n(this.window)} tokens | in ${n(m.input)} (cached ${n(m.cached)}) ` +
      `out ${n(m.output)} | ${(m.secs / 60).toFixed(1)} min`;
  }

  private record(event: Record<string, unknown>) { record(this.session, event); }
}

// The messages in a transcript's text, or why it isn't one.
function parse(text: string): Message[] | string {
  let x: unknown;
  try { x = JSON.parse(text); } catch (e: any) { return `it isn't valid JSON: ${e.message}`; }
  return invalid(x) || (x as Message[]);
}

// An edit as the smallest change that makes `b` from `a`: at index `at`, `remove` messages are replaced by `insert`.
// The record keeps only that, so it doesn't grow by a whole transcript per edit.
function splice(a: Message[], b: Message[]) {
  const A = a.map((m) => JSON.stringify(m)), B = b.map((m) => JSON.stringify(m));
  let at = 0, end = 0;
  while (at < A.length && at < B.length && A[at] === B[at]) at++;
  while (end < A.length - at && end < B.length - at && A[A.length - 1 - end] === B[B.length - 1 - end]) end++;
  return { at, remove: A.length - at - end, insert: b.slice(at, b.length - end) };
}

// Characters of text in messages; images and providers' raw data hardly count as tokens, so they're left out.
function size(x: unknown) {
  return JSON.stringify(x, (k, v) => (k === "raw" || k === "data" ? undefined : v)).length;
}
