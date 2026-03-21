---
name: large-context
description: Compress and analyze large text content (RFCs, documentation, data dumps, API responses, long discussions) using RLM. Keeps the main context clean by processing externally and returning only a structured summary. Use when pasted content exceeds ~2000 tokens or when systematic analysis is needed.
user-invocable: true
context: fork
allowed-tools: mcp__rlm__analyze_text, mcp__rlm__get_trajectory, Read
argument-hint: <what to analyze or extract from the content>
---

# Large Context Analysis via RLM

You are analyzing a large piece of text using RLM recursive inference to keep the main conversation context clean.

## Your task

Analyze the provided content:

**$ARGUMENTS**

## Instructions

1. **Receive the content** — the user has provided a large text block (RFC, documentation, API response, data dump, meeting notes, long discussion, etc.).

2. **Use `mcp__rlm__analyze_text`** to process it:
   - Set `question` to capture the user's intent precisely
   - Pass the full text as `text`
   - Choose `profile`:
     - `fast` — quick extraction or summarization
     - `balanced` — structured analysis with key points
     - `deep` — comprehensive analysis with cross-referencing

3. **The tool returns**:
   - `summary` — compressed overview
   - `key_findings` — specific important points
   - `warnings` — potential issues or caveats
   - `suggested_next_actions` — follow-up recommendations

4. **Deliver a clean response** to the user:
   - Lead with the answer to their question
   - Include key findings organized by relevance
   - Note any important warnings
   - Suggest next steps if appropriate
   - Include trajectory ID for reference

## Important

- The entire point is to avoid flooding the main context with raw content
- Your summary should be self-contained — the user shouldn't need to re-read the original text
- If the content is in a file, use Read to load it first, then pass to analyze_text
