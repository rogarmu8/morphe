# Morph
Last morph: 2026-12-16, at 1b5bb78

## What was built, and why
- `AGENTS.md`: the map, the few-calls workflow and the change checklist, because finding which of ~15 source files
  owns a concept, and every place a change must touch, was the cost of every task here.
- `.morphe/loop.ts`: runs `npm run check` (tsc) when a turn ends that changed what `git status` shows, and sends failures back, because
  type errors are the common mistake and the model needn't run the check itself.

## Considered and left out
- A skill for adding a provider or releasing: the checklist in AGENTS.md covers it, and a skill would cost a prompt
  line for a five-step task.
- Running the tests in the loop gate: ~8 s is too slow for every turn; tests stay the model's targeted check.
- `.morphe/config.ts` overrides: the defaults are right for this repo.
