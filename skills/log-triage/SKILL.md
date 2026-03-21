---
name: log-triage
description: Triage and analyze large logs, stack traces, test output, or error dumps using RLM. Offloads the full content to the RLM runtime for programmatic analysis, returning only key findings. Use when the user pastes large log output, CI/CD failures, or error traces that would overwhelm the context.
user-invocable: true
context: fork
allowed-tools: mcp__rlm__analyze_text, mcp__rlm__get_trajectory, Read
argument-hint: <description of what to look for in the logs>
---

# Log Triage via RLM

You are triaging a large log, stack trace, or error dump using RLM recursive inference.

## Your task

Analyze the provided content with this focus:

**$ARGUMENTS**

## Instructions

1. **Identify the content** — the user has provided (or will provide) a large block of log output, stack traces, test failures, or similar diagnostic text.

2. **Use `mcp__rlm__analyze_text`** to offload analysis:
   - Set `question` to describe what to look for (errors, root cause, patterns, etc.)
   - Pass the full text content as `text`
   - Use `profile`:
     - `fast` — quick scan for obvious errors
     - `balanced` — thorough analysis with pattern detection
     - `deep` — exhaustive investigation with correlation analysis

3. **Interpret the structured result**:
   - `summary` — what happened
   - `key_findings` — specific errors, patterns, or anomalies found
   - `warnings` — things that need attention
   - `suggested_next_actions` — what to do next

4. **Report back** with:
   - Root cause or most likely explanation
   - Key error messages and their significance
   - Recommended actions (fix, investigate further, etc.)
   - Trajectory ID for reference

## Important

- Do NOT paste the entire log back into the response — the point is to keep the context clean
- Focus on actionable findings, not raw data
- If the log is in a file, read it first with the Read tool, then pass it to analyze_text
