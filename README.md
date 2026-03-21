# RLM — Recursive Language Model Plugin for Claude Code

A Claude Code plugin that implements [Recursive Language Models](https://arxiv.org/abs/2512.24601) (RLM) to offload large-context analysis tasks from Claude's main context window. Instead of filling the conversation with thousands of lines of logs, code, or documentation, RLM processes them externally through an iterative REPL loop and returns only compact structured results.

## How It Works

The core idea from the [RLM paper](https://arxiv.org/abs/2512.24601):

1. **Context is loaded into a REPL variable** — never directly into the LLM prompt
2. **The LLM generates JavaScript code** in `` ```repl `` blocks to analyze the data
3. **Code executes in a sandboxed VM** (Node.js `vm` module) with `llm_query()` and `rlm_query()` available
4. **Results are fed back** as the next conversation turn
5. **Repeats** until `FINAL()` is called or max iterations are reached
6. **Compaction** summarizes conversation history when it grows too large

The sandbox provides:
- `context` — the data to analyze (string)
- `llm_query(prompt)` — single LLM call for extraction/summarization
- `llm_query_batched(prompts)` — parallel LLM calls
- `rlm_query(prompt, context)` — recursive sub-call with its own REPL loop
- `rlm_query_batched([{prompt, context}, ...])` — parallel recursive calls
- `FINAL(value)` — return the final answer
- `console.log()` — output visible in next iteration

## Tools

| Tool | Description |
|------|-------------|
| `analyze_text` | Analyze large text (logs, stack traces, RFCs, docs) using RLM. Returns structured summary. |
| `analyze_repo_slice` | Analyze repository files via glob patterns without loading them into Claude's context. |
| `analyze_git_diff` | Analyze a git diff between two refs. Returns risk areas, test implications, files to review. |
| `get_trajectory` | Retrieve summary and log of a previous RLM run by trajectory ID. |

## Skills

- `/repo-research <question>` — Deep codebase research using `analyze_repo_slice`
- `/log-triage <description>` — Triage large logs/errors using `analyze_text`
- `/large-context <question>` — Compress and analyze large text content

## Installation

```bash
claude plugin install <path-to-this-directory>
```

Or add to your Claude Code configuration manually. The plugin requires Node.js (bundled with Claude Code).

## Configuration

Environment variables (set in `settings.json` or shell):

| Variable | Default | Description |
|----------|---------|-------------|
| `RLM_MODEL` | `claude-sonnet-4-20250514` | Model for nested LLM calls |
| `RLM_MAX_FILES` | `100` | Max files for repo analysis |
| `RLM_MAX_TOTAL_BYTES` | `2000000` | Max total bytes for repo analysis |
| `RLM_MAX_TIMEOUT` | `180000` | Max timeout per RLM run (ms) |
| `RLM_MAX_DEPTH` | `1` | Max recursion depth for `rlm_query()` |
| `RLM_COMPACTION_THRESHOLD` | `0.85` | When to compact history (0-1) |
| `RLM_LLM_TIMEOUT` | `120000` | Timeout per LLM call (ms) |

### Profiles

Each tool accepts a `profile` parameter:

| Profile | Max Iterations | Timeout | Use Case |
|---------|---------------|---------|----------|
| `fast` | 5 | 60s | Quick lookups, simple extraction |
| `balanced` | 15 | 180s | Standard analysis (default) |
| `deep` | 30 | 300s | Thorough investigation |

## Architecture

```
src/
├── index.ts        — MCP server entry point (stdio transport)
├── engine.ts       — Core RLM iterative REPL loop
├── repl.ts         — VM-sandboxed JavaScript REPL
├── llm.ts          — Claude CLI wrapper (claude -p)
├── tools.ts        — MCP tool handlers
├── file-loader.ts  — File discovery with glob patterns
├── config.ts       — Configuration from env vars
└── types.ts        — Shared TypeScript interfaces
```

## How It Helps

- **Large log analysis**: Instead of pasting 10,000 lines of logs into the conversation, RLM processes them externally and returns "3 errors found, root cause is X"
- **Repo-wide research**: Scans hundreds of files without consuming context — "found 12 files using deprecated API, here are the patterns"
- **Git diff review**: Analyzes diffs programmatically, identifying risk areas and test implications
- **Context preservation**: Claude's main context stays clean for the actual conversation

## References

- Zhang, A. et al. "Recursive Language Models" — [arxiv.org/abs/2512.24601](https://arxiv.org/abs/2512.24601)

## License

MIT
