# CLAUDE.md — AI Task Prioritizer Agent

## Project Overview

This is a Chrome Extension (Manifest V3) that implements an **agentic AI loop** using Azure OpenAI (Chat Completions with tool calling). The user enters tasks with deadlines, complexity, and importance ratings. The agent calls the model multiple times in a loop — carrying the full conversation history each turn — to produce a prioritized ranked list with visible reasoning.

## Architecture

```
popup.html  →  popup.js  →  agent.js  →  Azure OpenAI API
                                ↓
                           tools.js (executeTool dispatcher)
                                ↓
                    get_current_datetime()
                    calculate_priority_score()
                    research_task_context()  →  Wikipedia API
```

**No backend.** All API calls are made directly from the extension popup using `fetch`. The Azure OpenAI endpoint, deployment name and API key are stored in `chrome.storage.local`.

## File Responsibilities

| File | Responsibility |
|---|---|
| `manifest.json` | MV3 extension config — permissions, host_permissions, popup entrypoint |
| `tools.js` | Tool schemas (`TOOL_DEFINITIONS`) + implementations + `executeTool` dispatcher |
| `agent.js` | `TaskPrioritizerAgent` class — manages `messages[]` history, runs the agentic loop, calls `executeTool` |
| `popup.html` | Extension UI — task form, reasoning log, result panel |
| `popup.js` | UI state, task CRUD, calls `agent.run()`, renders each step in real-time |
| `styles.css` | Dark-theme styles |
| `test_agent.py` | Python copy of the agent loop and tools; writes `llm_logs/example_run.md`. Keep its tool schemas and scoring formula in sync with `tools.js` |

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
messages = [system prompt, user message]
while (turns < 15):
    response = callLLM(messages)
    if the reply has tool_calls:
        messages.push(assistant_message)          // with its tool_calls
        for each tool_call:
            result = executeTool(name, JSON.parse(arguments))
            messages.push({role: "tool", tool_call_id, content: result})
    else if finish_reason == "stop":  → surface final text, done
    else:                             → report finish_reason as an error, stop
```

`messages[]` grows with every turn — the model always receives the full history.

## Adding a New Tool

1. Add a `{type: "function", function: {name, description, parameters}}` object to the `TOOL_DEFINITIONS` array in `tools.js` (and to `test_agent.py`)
2. Implement the function in `tools.js`
3. Add a `case` to the `executeTool` switch statement
4. Update the system prompt in `agent.js` to describe when to use the new tool

## Running Locally

1. `chrome://extensions/` → enable **Developer mode**
2. **Load unpacked** → select this `Assignment_3/` folder
3. Click the extension icon → enter your Azure OpenAI endpoint, deployment name and API key → Save
4. Add tasks → click **⚡ Prioritize Tasks**

## Key Constraints

- **MV3 service worker**: no `background.js` needed; all logic runs in the popup context
- **Hosts**: the popup calls Azure directly, so `host_permissions` in `manifest.json` must cover the endpoint's host (`*.openai.azure.com`, `*.services.ai.azure.com`, `*.cognitiveservices.azure.com`)
- **API**: Azure OpenAI v1 API (`{endpoint}/openai/v1/chat/completions`, `api-key` header). No `api-version` is needed; `model` is the deployment name
- **Model**: whichever deployment the user enters; it must support tool calling. `max_tokens` and `temperature` are deliberately not sent, because some reasoning models reject them
- **Max turns**: hard-capped at 15 iterations in the agent loop to prevent runaway calls
