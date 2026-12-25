# CLAUDE.md — AI Task Prioritizer Agent

## Project Overview

This is a Chrome Extension (Manifest V3) that implements an **agentic AI loop** using the Anthropic Claude API. The user enters tasks with deadlines, complexity, and importance ratings. The agent calls Claude multiple times in a loop — carrying the full conversation history each turn — to produce a prioritized ranked list with visible reasoning.

## Architecture

```
popup.html  →  popup.js  →  agent.js  →  Anthropic API
                                ↓
                           tools.js (executeTool dispatcher)
                                ↓
                    get_current_datetime()
                    calculate_priority_score()
                    research_task_context()  →  Wikipedia API
```

**No backend.** All API calls are made directly from the extension popup using `fetch`. The Anthropic API key is stored in `chrome.storage.local`.

## File Responsibilities

| File | Responsibility |
|---|---|
| `manifest.json` | MV3 extension config — permissions, host_permissions, popup entrypoint |
| `tools.js` | Tool schemas (`TOOL_DEFINITIONS`) + implementations + `executeTool` dispatcher |
| `agent.js` | `TaskPrioritizerAgent` class — manages `messages[]` history, runs the agentic loop, calls `executeTool` |
| `popup.html` | Extension UI — task form, reasoning log, result panel |
| `popup.js` | UI state, task CRUD, calls `agent.run()`, renders each step in real-time |
| `styles.css` | Dark-theme styles |

## Tools

### `get_current_datetime`
- **No inputs**
- Returns real current date/time so the LLM can compute deadline gaps accurately
- Called first, every run

### `calculate_priority_score`
- **Inputs:** `task_name`, `deadline_days`, `complexity` (1–5), `importance` (1–5)
- Deterministic formula: `urgency × 0.45 + importance × 0.40 + complexity_penalty`
- Returns score 0–100 with label: `CRITICAL / HIGH / MEDIUM / LOW`

### `research_task_context`
- **Input:** `task_description` (string)
- Hits Wikipedia search API (`origin=*` for CORS), falls back to built-in heuristics database
- Returns duration estimate, productivity tips, suggested approach

## Agentic Loop (`agent.js`)

```
while (turns < 15):
    response = callClaude(systemPrompt, messages)
    if stop_reason == "end_turn":  → surface final text, done
    if stop_reason == "tool_use":
        for each tool_use in response:
            result = executeTool(name, input)
        messages.push(assistant_message)
        messages.push(tool_results)
```

`messages[]` grows with every turn — Claude always receives the full history.

## Adding a New Tool

1. Add a schema object to `TOOL_DEFINITIONS` array in `tools.js`
2. Implement the function in `tools.js`
3. Add a `case` to the `executeTool` switch statement
4. Update the system prompt in `agent.js` to describe when to use the new tool

## Running Locally

1. `chrome://extensions/` → enable **Developer mode**
2. **Load unpacked** → select this `Assignment_3/` folder
3. Click the extension icon → paste your Anthropic API key → Save
4. Add tasks → click **⚡ Prioritize Tasks**

## Key Constraints

- **MV3 service worker**: no `background.js` needed; all logic runs in the popup context
- **CORS**: Anthropic API requires the `anthropic-dangerous-direct-browser-access: true` header when called from a browser
- **Model**: uses `claude-opus-4-8` — change in `agent.js → _callClaude()` to swap models
- **Max turns**: hard-capped at 15 iterations in the agent loop to prevent runaway calls
