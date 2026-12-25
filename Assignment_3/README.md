# Assignment 3 — AI Task Prioritizer (Agentic Chrome Plugin)

A Chrome extension that uses an **agentic AI loop** to intelligently rank your tasks by priority.  
An LLM (your Azure OpenAI deployment) is called multiple times in a loop — each turn carrying the full conversation history — and uses three custom tools to reason about deadlines, scores, and task context.

---

## Demo

Add tasks → click **⚡ Prioritize Tasks** → watch the reasoning chain appear in real-time → get a ranked list.

---

## Agentic Loop Flow

```
User Input
  │
  ▼
Turn 1 → LLM decides to call get_current_datetime
  │               ↓ result fed back
Turn 2 → LLM calls calculate_priority_score (once per task)
  │               ↓ results fed back
Turn 3 → LLM calls research_task_context (1–2 complex tasks)
  │               ↓ result fed back
Turn 4 → LLM produces final ranked list
```

Every turn sends **all** prior messages (queries, tool calls, tool results) so the model retains full context.

---

## Custom Tools

### 1. `get_current_datetime`
Gets the **real current date and time**.  
An LLM cannot know the actual date without this — using it prevents deadline hallucinations.

| Field | Type | Description |
|---|---|---|
| *(no inputs)* | — | — |
| **Returns** | object | `iso_datetime`, `formatted_date`, `day_of_week`, `timestamp_ms` |

---

### 2. `calculate_priority_score`
Applies a **deterministic weighted formula** to score each task 0–100.

| Input | Type | Description |
|---|---|---|
| `task_name` | string | Name of the task |
| `deadline_days` | number | Days left (negative = overdue, 999 = no deadline) |
| `complexity` | number 1–5 | How hard the task is |
| `importance` | number 1–5 | How much it matters |

Formula weights: **Urgency 45% · Importance 40% · Complexity penalty 15%**  
Returns: score, label (`CRITICAL / HIGH / MEDIUM / LOW`), full breakdown.

---

### 3. `research_task_context`
Fetches **real-world context** via the Wikipedia API (CORS-safe), falling back to a built-in productivity heuristics database.

| Input | Type | Description |
|---|---|---|
| `task_description` | string | e.g. `"write technical report"` |

Returns: Wikipedia snippet (if found), typical duration estimate, productivity tips, suggested approach.

---

## LLM Logs

See [`llm_logs/`](llm_logs/) for conversation logs showing every tool call and result for example runs.

To regenerate them, run the same agent loop from Python with four sample tasks (PowerShell):

```powershell
cd Assignment_3
$env:AZURE_OPENAI_ENDPOINT   = "https://your-resource.openai.azure.com"
$env:AZURE_OPENAI_DEPLOYMENT = "your-deployment-name"
$env:AZURE_OPENAI_API_KEY    = "your-key"
python test_agent.py
```

This writes `llm_logs/example_run.md`.

---

## Installation

1. `git clone https://github.com/shashank288/EAG_V4.git`
2. Open Chrome → `chrome://extensions/`
3. Enable **Developer mode** (top-right toggle)
4. Click **Load unpacked** → select the `Assignment_3/` folder
5. Click the extension icon → enter your Azure OpenAI **endpoint** (e.g. `https://your-resource.openai.azure.com`), **deployment name** and **API key** → Save

You need an Azure OpenAI resource with a deployed chat model that supports tool calling (for example GPT-4.1 or GPT-4o). The extension uses the Azure OpenAI v1 API, so no `api-version` is needed.

---

## Example Output

**Input tasks:**
- "Write project report" — due in 2 days, complexity 4, importance 5
- "Review teammate's code" — due in 7 days, complexity 2, importance 3
- "Update documentation" — no deadline, complexity 2, importance 2

**Agent output** (scores come from `calculate_priority_score`; the reasoning wording varies between runs):
```
## Priority Ranking

**Rank 1 — Write project report** 🟠 HIGH (score: 68/100)
Reasoning: Due in 2 days with maximum importance; it outranks everything else despite its complexity.

**Rank 2 — Review teammate's code** 🟡 MEDIUM (score: 43/100)
Reasoning: 7-day deadline with moderate importance; important but not yet urgent.

**Rank 3 — Update documentation** 🟢 LOW (score: 15/100)
Reasoning: No deadline and low importance; can be deferred.

**Summary:** Start on the project report now — it's due in 2 days and is the highest-priority task.
```

Score breakdown, e.g. for the project report: urgency 82 × 0.45 = 37, importance (5/5) × 100 × 0.40 = 40, complexity penalty −(4−1) × 3 = −9 → **68**.

---

## File Structure

```
Assignment_3/
├── manifest.json   — Chrome extension manifest (MV3)
├── popup.html      — Extension UI
├── styles.css      — Dark-theme styles
├── popup.js        — UI logic, task management, step rendering
├── agent.js        — Agentic loop (multi-turn Azure OpenAI calls)
├── tools.js        — Tool definitions + implementations
├── test_agent.py   — Same agent loop in Python; writes llm_logs/example_run.md
├── llm_logs/       — Conversation logs from example runs
├── SPEC.md         — Specification
├── CLAUDE.md       — Project notes for AI coding assistants
└── README.md       — This file
```
