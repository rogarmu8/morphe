# How morphe works

```
main.ts ──► sessions.ts   (-s) pick a session; morphe moves to its folder
   ├──► trust.ts        the project's root; may its AGENTS.md, .agents/ and .morphe/ be used?
   ├──► overrides.ts    puts ~/.morphe/ and .morphe/ files in place of morphe's
   └──► cli.ts ──► loop.ts ──► connector.ts ──► providers/anthropic.ts   one streamed request, translated
                      │                      └► providers/openai.ts       to and from morphe's message format
                      ├──────► tools.ts       runs the tool calls (bash)
                      └──────► context.ts     transcript.json + meter; adopts the model's edits
                                  └──► sessions.ts   where sessions live, the lock, the permanent record
       prompt.ts + skills.ts ──► the system prompt
```

1. `loop.ts` sends the transcript to the model through a **connector**.
2. For each tool call, it runs the tool and appends the result, followed by a **meter line**:
   `[morphe] turn 4 | context 18,210 / 1,000,000 tokens | in 61,200 (cached 52,000) out 3,100 | 1.2 min`.
3. It writes `~/.morphe/sessions/<id>/transcript.json`. Before the next call, if that file changed (the model edited it
   with bash, or you did), **the edited version is what gets sent**. If the edit isn't a valid transcript, or the API
   rejects it, morphe puts the previous version back and tells the model why.
4. A reply without a tool call ends the turn.

The transcript is in morphe's own format, so it doesn't depend on any provider. You can switch `MORPHE_MODEL` and continue a
session with another model. Thinking blocks are kept with their provider's raw data and replayed only to that
provider.

What you can count on:

- **Nothing half-written.** Files are written whole (a temporary file, then a rename). A transcript that doesn't parse
  is never overwritten: morphe refuses to open it and says so.
- **One morphe per session.** A second morphe on the same session is refused while the first runs; a lock left by a morphe that
  died is taken over.
- **Stopping is clean.** Ctrl-C stops the running command, with everything it started, and ends the turn; a reply
  still streaming in is dropped, not kept half-written. When morphe exits or is stopped, its commands go with it, and so
  do the jobs they left running in the background (a server the model started doesn't keep its port). When the
  session continues, the calls that never finished get a result saying so (the API requires one).
- **Cut-off replies don't run.** A reply that hit the output limit may end in a half-written command, so none of its
  calls run, and the model is told why.
- **A turn that ends early doesn't break the next one.** After an error, Ctrl-C or a refusal, the transcript ends with
  a user message. APIs reject two user messages in a row, so morphe sends messages of the same role in a row as one.
- **Network trouble is waited out.** A lost connection, a timeout or an overloaded server is retried by the SDK, and
  past that morphe tries again five more times over about a minute before the turn ends with the error. A stream that
  ends before the reply is complete counts as a lost connection: its partial reply never passes for the answer.
- **Refused and empty replies stay out.** A refusal's partial reply (which may end in a cut-off command) is left out of
  the transcript, so it isn't sent again. An empty reply is left out too, and the model is asked again. The record
  keeps both.
- **Long outputs stay out of the way.** The model sees the first and last 15,000 bytes, and the file named in the
  result holds the rest. morphe reads only those parts, so a command that prints gigabytes doesn't fill its memory.

## Sessions

```
~/.morphe/sessions/<id>/transcript.json   the context: what the next model call sends, and what the model edits
~/.morphe/sessions/<id>/meta.json         the project folder, the title, the meter
~/.morphe/sessions/<id>/out/              the full output of every command
~/.morphe/sessions/<id>/lock              the pid of the morphe that has the session open
~/.morphe/records/<id>.jsonl              the permanent record
```

**The transcript is the model's; the record is yours.** When the model trims its context, what it removed is gone
from the transcript, but not from the record. That's an append-only log of every message, every edit the model made
(as the smallest change: which messages it replaced, and with what), every restore and every summary, one JSON event
per line. It's kept outside the session folder so it doesn't become context the model has to manage. Use it to debug,
audit or replay a session:

```bash
jq -c '{at, type}' ~/.morphe/records/<id>.jsonl
```

**The last resort.** morphe never compacts on a schedule: keeping the context small is the model's job, and the meter
shows it the size. Only when the next request would no longer fit (its estimated size passes `MORPHE_COMPACT_AT` of the
window, or the API answers that it's too long) does morphe ask the model for a summary of the whole conversation and
replace the transcript with it. The model writes the summary, so it decides what matters, and the full conversation
stays in the record. The conversation goes to the model as text, without thinking or images and with long command
outputs cut, and it's cut in the middle to about half the window (or less, if that's still too long), so the request
for the summary always fits. If three summaries in one turn can't make it fit, morphe stops with an error instead of
looping.

**Finding sessions.** `morphe -c` continues the newest session in the current folder. `morphe -s` lists every session from
every project (when, where, and its first message), newest last and numbered from it, so `1` is the one you used last;
type a number to open it. A session always runs in its own project folder, with that project's overrides and skills,
wherever you open it from. A session nothing was said in leaves nothing behind.
