# Token & Context Discipline (aeolus-guard)

Keep active context lean so first-party prompt caches stay hot and quota lasts longer:

1. **Delegate broad exploration**: Use the `research` subagent for multi-file codebase surveys, long doc ingestion, or wide log hunts so raw files stay in a disposable context and only a compact summary enters the main thread.
2. **Search before reading**: Use `rg -n` / `grep` to find exact line ranges first, then call `read_file` with targeted `StartLine` / `EndLine` slices (<=220 lines). Never dump whole large files when you only need one function or section.
3. **Never re-read unchanged files**: Reuse facts already read in the session instead of re-fetching identical files.
4. **Bound command output**: Keep shell output compact (`--quiet`, `head -n`, `tail -n`, targeted filters). When running verbose builds or tests, print summaries or only failing output rather than full logs.
5. **Compact at milestones**: After finishing an exploration/planning phase or when context crosses ~160k tokens (especially after a cold-cache pause), recommend `/compact <next-focus>` to drop dead tool outputs.
6. **Methodical skill & tool selection**: Load a `SKILL.md` only when the task genuinely fits its lane—never speculatively or stacked for simple lookups. Stop at `SKILL.md` unless you hit an edge case needing `references/playbook.md`. Pick the single cheapest tool (local check or one targeted lazy MCP schema) before fan-outs or subagents.
