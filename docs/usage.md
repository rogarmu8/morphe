# Using morphe

## Install

You need Node 22.18 or later (`node -v`). Then:

```bash
npm install -g github:rogarmu8/morphe
```

That's it: `morphe` is on your PATH, and `mo` is the same command, shorter. Run the same command again to update, and `npm uninstall -g morphe` to remove it. There's
no build step: morphe runs its `.ts` files as they are. (Node won't run TypeScript inside `node_modules`, so `bin/morphe.js`
strips the types of morphe's own files itself when it's installed there, with the same function Node uses.)

morphe runs on Linux, macOS and Windows. On Windows, commands run in Git Bash, so install
[Git for Windows](https://git-scm.com/downloads/win) first; morphe finds its `bash.exe` (`MORPHE_BASH` points at another
one). Under WSL, morphe is on Linux.

To work on morphe itself, use a clone instead: `git clone https://github.com/rogarmu8/morphe.git && cd morphe && npm install &&
npm link`. `morphe` then runs the clone, so your edits take effect at once.

Then log in to a model provider:

```bash
morphe login
```

It asks which provider (Anthropic, OpenAI, OpenRouter or DeepSeek), then how: in the browser, or with an API key. Then
it lists that provider's models to pick one, and its thinking level. Everything is a numbered list. See
[Log in](#log-in).

Or just run `morphe` and type `/login` there: the same questions, at morphe's prompt.

## Run

```bash
cd your/project
morphe                                  # interactive; Ctrl-C interrupts a turn, Ctrl-D exits
morphe "fix the failing test"           # interactive, with a first message
morphe -c                               # continue the last session in this folder
morphe -s                               # list every session, and pick one by number
morphe --session <id>                   # continue a session by its id
morphe -p "fix the failing test"        # headless: the work on stderr, the final reply on stdout
git diff | morphe -p                    # headless, with the message on stdin
morphe login                            # log in to a model provider
morphe model                            # pick the model and its thinking level
```

In a session, a line that starts with `/` is a command for morphe, not a message for the model (Tab completes them):

| Command | |
|---|---|
| `/login [provider]` | log in, as `morphe login` does; the model you pick is used from the next message on |
| `/logout [provider]` | as `morphe logout` |
| `/model [<provider>/<model> [level]]` | pick the model and its thinking level, as `morphe model` does, for the rest of the session |
| `/help` (or just `/`) | list the commands |
| `/exit` | leave morphe (or Ctrl-D) |
| `/skill:<name> [request]` | load a skill (see [Skills](skills.md)) |

Ctrl-C while a command waits for an answer cancels it.

Headless runs exit with `0` (done), `1` (error), `2` (bad setup: an unknown option, a missing session, an untrusted
project), `3` (the model declined) or `130` (interrupted).

### Log in

`morphe login` (or `morphe login <provider>`) asks how to log in:

| Provider | In the browser | With an API key |
|---|---|---|
| `anthropic` | Anthropic's own sign-in: morphe runs `ant auth login` ([Anthropic's CLI](https://github.com/anthropics/anthropic-cli), installed separately), and the Anthropic SDK uses that sign-in by itself | paste a key |
| `openai` | Sign in with ChatGPT, OpenAI's sign-in for open-source apps: morphe then uses your ChatGPT plan (Go, Plus, Pro or Business), with `chatgpt/<model>` | paste a key (billed to your API account), with `openai/<model>` |
| `openrouter` | OpenRouter's sign-in for apps, which gives morphe a key of your own | paste a key |
| `deepseek` | it has no sign-in for apps like morphe: this opens the page where you create a key, and you paste it | paste a key |

morphe checks a pasted key with the provider before saving it. Keys and the ChatGPT sign-in go in `~/.morphe/auth.json`,
readable only by you (if `~/.morphe` is a git repository, keep that file out of it). The ChatGPT sign-in lasts an hour at a
time and morphe renews it, for up to 30 days of not using it. `morphe logout [provider]` removes a key; `morphe logout chatgpt` ends
the ChatGPT sign-in, at OpenAI too; for the browser sign-in to Anthropic, it's `ant auth logout`.

A Claude subscription (Pro, Max...) can't be used: Anthropic allows it only in its own apps, so morphe never borrows
Claude Code's sign-in. A ChatGPT plan can, through OpenAI's sign-in for apps; morphe doesn't borrow Codex's either.

An environment variable wins over a saved key: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`,
`OPENROUTER_API_KEY`, or `MORPHE_API_KEY` for any of them.

### Models

`morphe model` lists the models of every provider you're logged in to, numbered (type part of a name to narrow a long
list), then the thinking levels: the ones the model takes, for Claude (the Models API says), or all of them for the
others. Your choice goes in `~/.morphe/settings.json`. `morphe model <provider>/<model> [level]` sets them directly; `default`
leaves the level to the provider.

```
$ morphe model
morphe uses deepseek/deepseek-flash, thinking high. Looking up the models you can use...
  Not logged in to: openai, chatgpt, openrouter (morphe login)
   1. anthropic/claude-opus-5-5
   2. anthropic/claude-sonnet-5-5
   3. deepseek/deepseek-flash  (now)
   4. deepseek/deepseek-v4-pro
Model (a number, part of a name, or Enter to keep deepseek/deepseek-flash): 1
Thinking level:
     0. default (high)
     1. low
     ...
```

`MORPHE_MODEL=<provider>/<model id>` and `MORPHE_EFFORT` win over that choice, for one run:

```bash
MORPHE_MODEL=anthropic/claude-sonnet-5-5 morphe
MORPHE_MODEL=openai/<model> morphe
MORPHE_MODEL=chatgpt/<model> morphe                 # your ChatGPT plan: morphe login lists its models
MORPHE_MODEL=deepseek/deepseek-flash morphe
MORPHE_MODEL=openrouter/<vendor>/<model> morphe

# Anything else that speaks OpenAI Chat Completions: Ollama, llama.cpp, vLLM, Groq...
MORPHE_MODEL=openai/qwen3-coder MORPHE_BASE_URL=http://localhost:11434/v1 MORPHE_WINDOW=262144 morphe
```

With `MORPHE_BASE_URL` set, the `openai` provider sends `MORPHE_API_KEY` and never your OpenAI key, which is only for OpenAI.

For Claude models, morphe asks the Models API for the context window, the output limit, and whether the model takes
adaptive thinking and an effort level, so older models get only what they support. Other providers don't say, so morphe
assumes a 128K window (1M for DeepSeek): set `MORPHE_WINDOW` for yours.

Other settings: `MORPHE_EFFORT` (`low` to `max`; Anthropic defaults to `high`, other providers get nothing unless set),
`MORPHE_WINDOW` (the context window in tokens: shown in the meter, and used for the last-resort summary),
`MORPHE_COMPACT_AT` (the share of the window that triggers that summary, default `0.95`), `MORPHE_TRUST=1` (see
[Trust](overrides.md#trust)), `MORPHE_BASH` (the bash that runs commands). Defaults that aren't environment variables live in `config.ts`, which you can replace like any file.

> **No sandbox.** Commands run as you, with your files, network and credentials, and nothing asks first. Only the
> API key variables morphe uses are removed from their environment (`HIDDEN_ENV` in `config.ts`). That keeps them out of
> logs and test runs by accident; it doesn't hide them from a command that goes looking (they're in morphe's own
> process, readable in `/proc/<pid>/environ` or with `ps eww`, and the keys `morphe login` saved are in `~/.morphe/auth.json`).
> Pass a key in the environment, never as a command-line argument: `ps` shows every process's arguments to the model.
> What keeps them out of the context is that morphe cuts its keys and tokens out of every command's output before the
> model sees it, so one that turns up in a test's log or `ps eww` never reaches the transcript, the record or the
> provider. That stops accidents, not a command set on getting them (it could encode them first). The sessions and
> records folders are yours alone (`0700`): they hold whatever the model read. A `morphe -p` the model starts uses those saved keys
> and sign-ins. Use a container or VM for code you don't trust.
