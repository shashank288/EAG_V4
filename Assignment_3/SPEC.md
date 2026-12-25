# SPEC.md — AI Task Prioritizer: Specification

## Purpose

Help users determine what to work on next by converting a list of tasks (with deadlines, complexity, and importance ratings) into a **priority-ranked list with AI reasoning** — using an agentic loop that calls real tools rather than relying on the LLM to guess.

---

## Assignment Requirements Mapping

| Requirement | How it is satisfied |
|---|---|
| Chrome Plugin (or App) | Chrome Extension, Manifest V3 |
| Handle something LLM can't do alone | Real current datetime, deterministic priority math, live Wikipedia lookups |
| Call LLM multiple times in a loop | `agent.js` loops until the model replies without tool calls (`finish_reason: "stop"`), sending full history each turn |
| Each query carries all past interactions | `messages[]` accumulates every assistant turn + tool result before each API call |
| Show the agent's reasoning chain | Every tool call and result rendered in the popup UI in real-time |
| At least 3 custom tool functions | `get_current_datetime`, `calculate_priority_score`, `research_task_context` |
| Clear name, described schema, helpful error message | Each tool has a `description`, typed JSON-schema `parameters`, and throws descriptive errors |

---

## Functional Requirements

### FR-1: Task Input
- User can add one or more tasks
- Each task has: **name** (required), **deadline** (date picker, optional), **complexity** (slider 1–5), **importance** (slider 1–5), **notes** (text, optional)
- Tasks can be removed individually
- The "Prioritize" button is disabled until at least one named task exists and the Azure OpenAI settings are saved

### FR-2: Azure OpenAI Settings
- User enters the Azure OpenAI **endpoint**, **deployment name** and **API key** once; they are persisted in `chrome.storage.local`
- The endpoint must be an `https://` URL; any path pasted after the host is ignored
- Key is masked in the input field after saving
- Collapsible section to keep the UI clean on repeat use

### FR-3: Agentic Execution
- On "Prioritize Tasks", a `TaskPrioritizerAgent` is instantiated with the saved Azure OpenAI settings
- The agent runs a multi-turn loop, calling the user's deployment through the Azure OpenAI v1 Chat Completions API (`{endpoint}/openai/v1/chat/completions`, `api-key` header, no `api-version`)
- Full conversation history (`messages[]`, starting with the system prompt) is sent on every turn
- Loop terminates when the model replies without tool calls (`finish_reason: "stop"`), on any other finish reason such as `length` or `content_filter` (reported as an error), or after 15 iterations (safety cap)

### FR-4: Tool Execution
- **`get_current_datetime`**: called every run as the first tool; returns real ISO datetime
- **`calculate_priority_score`**: called once per task; applies weighted formula → score 0–100
- **`research_task_context`**: called for 1–2 of the most complex/ambiguous tasks; hits Wikipedia API, falls back to heuristics
- All tools are executed synchronously in the popup context (no service worker needed)

### FR-5: Reasoning Chain Display
- Every step (LLM thinking, tool call, tool result, error) is appended to the reasoning log in real-time
- Steps are colour-coded by type (purple = LLM, green = tool call, lime = tool result, red = error)
- Log is scrollable; truncates very long JSON/text to 500 chars with an ellipsis

### FR-6: Final Result
- After the agent finishes, the final ranked list is displayed in a separate result panel
- Format: ranked tasks with score, priority badge (🔴🟠🟡🟢), and one-sentence reasoning per task, plus a summary sentence

---

## Non-Functional Requirements

| Attribute | Requirement |
|---|---|
| Correctness | Priority scores must be deterministic — same inputs always produce the same output |
| Latency | UI remains responsive during API calls; no blocking on the main thread |
| Privacy | API key stored only in `chrome.storage.local`; never logged, and sent only to the user's Azure OpenAI endpoint |
| Resilience | Tool errors are caught and returned as `{error: message}` so the agent can recover gracefully |
| Simplicity | No build step, no bundler, no backend — load unpacked and it works |

---

## Priority Score Formula

```
urgency_score     = f(deadline_days)   // see urgency table below
urgency_part      = urgency_score × 0.45
importance_part   = (importance / 5) × 100 × 0.40
complexity_penalty = -(complexity - 1) × 3   // range: 0 to -12

final_score = clamp(urgency_part + importance_part + complexity_penalty, 0, 100)
```

**Urgency table:**

| Deadline | Urgency score |
|---|---|
| Overdue (< 0 days) | 100 |
| Today | 97 |
| 1 day | 90 |
| 2 days | 82 |
| 3 days | 72 |
| 5 days | 60 |
| 7 days | 48 |
| 14 days | 32 |
| 30 days | 18 |
| > 30 days | 8 |
| No deadline | 5 |

**Priority labels:**

| Score | Label | Badge |
|---|---|---|
| 80–100 | CRITICAL | 🔴 |
| 60–79 | HIGH | 🟠 |
| 40–59 | MEDIUM | 🟡 |
| 0–39 | LOW | 🟢 |

---

## System Prompt (summarised)

The agent is instructed to:
1. Call `get_current_datetime` first
2. Compute `deadline_days` for each task
3. Call `calculate_priority_score` for every task (no skipping)
4. Call `research_task_context` for the 1–2 most complex tasks
5. Return a ranked list in a specified markdown format with a summary line

---

## Out of Scope

- Google Calendar integration (OAuth complexity out of scope for this assignment)
- Persistent task storage across sessions
- Notifications / background monitoring
- Mobile / non-Chrome browsers
