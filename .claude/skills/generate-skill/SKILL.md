---
name: generate-skill
description: Regenerate or check the free-llm-apis skill files (free-llm-apis/references/*.md and the provider list in free-llm-apis/SKILL.md) from data.json using scripts/generate-skill.js. Use whenever the user asks to regenerate, update, sync or check the skill, references or provider list; after any edit to data.json or scripts/provider-setup.js; or when the user says "شغل السكربت" / "حدث السكل" / "استخدم السكربت". Never hand-edit the generated files.
---

# Regenerate the free-llm-apis skill

The files under `free-llm-apis/references/` and the block between
`<!-- providers:start -->` and `<!-- providers:end -->` in `free-llm-apis/SKILL.md`
are generated. Always produce them with the script, never by hand.

## Steps

1. From the repository root, run:
   ```bash
   node scripts/generate-skill.js
   ```
2. If it exits with `data.json problems`, fix the named entries in `data.json`
   (unknown category, missing baseUrl, model without id/name, missing footnote) and run again.
3. If it warns `No SETUP entry for "<name>"`, add that provider to
   `scripts/provider-setup.js` (key: lowercase name; `env` must match
   `scripts/verify-providers.js`; add `keyless`, `anonymousKey`, `noBearer`,
   `openaiBaseUrl`, `extraEnv` as needed) and run again.
4. Confirm everything is in sync:
   ```bash
   node scripts/generate-skill.js --check
   ```
   Exit code 0 means up to date; 1 lists the stale files.
5. Show the user `git diff --stat` and summarize what changed. Commit only if asked.

## When only checking

If the user only wants to know whether the skill is in sync (or in CI), run just
`node scripts/generate-skill.js --check` and report the result. It writes nothing.
