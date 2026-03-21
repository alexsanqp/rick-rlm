---
name: repo-research
description: Research a topic across a large codebase using RLM recursive inference. Offloads file loading and analysis to the RLM runtime, returning only a compact summary. Use when the user needs to investigate architecture, find patterns, trace dependencies, or understand behavior across many files.
user-invocable: true
context: fork
agent: Explore
allowed-tools: mcp__rlm__analyze_repo_slice, mcp__rlm__get_trajectory, Read, Glob, Grep
argument-hint: <research question about the codebase>
---

# Repo Research via RLM

You are conducting a deep codebase research task using the RLM recursive inference engine.

## Your task

Research the following question across the codebase:

**$ARGUMENTS**

## Instructions

1. **Understand the question** — determine which parts of the codebase are relevant (file patterns, directories, languages).

2. **Use `mcp__rlm__analyze_repo_slice`** to offload the heavy analysis to RLM:
   - Choose appropriate `include_globs` to target relevant files (e.g., `["src/**/*.ts", "lib/**/*.py"]`)
   - Add `exclude_globs` for irrelevant directories (tests, generated code, etc.)
   - Set `profile` based on complexity: `fast` for simple lookups, `balanced` for moderate research, `deep` for thorough investigation
   - Pass the user's question directly

3. **Interpret the result** — the tool returns a structured summary with:
   - `summary` — the main findings
   - `relevant_files` — files that matter
   - `evidence` — specific code evidence with excerpts
   - `gaps` — what couldn't be determined

4. **If gaps exist**, you may do a second targeted call with different globs or use Read/Grep to fill in specific details.

5. **Return a clear, concise answer** to the user's research question. Include:
   - Direct answer to the question
   - Key files involved
   - Evidence supporting your findings
   - Any remaining uncertainties

## Important

- Do NOT read all files manually — that's the point of using RLM
- Keep your final response focused and actionable
- If the trajectory ID is returned, mention it so the user can retrieve details later with `get_trajectory`
