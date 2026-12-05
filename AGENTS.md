# Aniseekr — shared agent entry point

Read `CLAUDE.md` in this directory before editing. It is the repository's shared
guide for all agents, including Alma and Codex, and owns the rules map, protected
paths, UI requirements, and verification commands.

Every coding task starts with the `flow` skill, before the first edit:

1. Load the full skill: use Alma's `Skill` tool with `skill: "flow"` when
   available; in Codex, read the `SKILL.md` from the available-skills catalog.
   On this workstation it lives at `~/.claude/skills/flow/SKILL.md` (also exposed
   through `~/.codex/skills/flow/SKILL.md`). Mentioning the name alone is not enough.
2. State the S/M/L size and required verification, then follow the selected route.
3. Before real E2E or QA, load `e2e-protocol` and follow its evidence requirements.

If the skill cannot be found or read, report that before editing; do not silently
skip the workflow. CLI-specific hooks in `.claude/settings.json` must not be
assumed to run in another host.
