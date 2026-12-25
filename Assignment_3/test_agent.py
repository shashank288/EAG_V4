"""
Test script for Assignment_3: AI Task Prioritizer Agent
Runs the same agentic loop as the Chrome extension, but in Python.
Captures the full LLM conversation log to stdout and to a file.

Usage:
  set ANTHROPIC_API_KEY=sk-ant-...
  python test_agent.py
"""

import json
import os
import sys
import urllib.request
import urllib.error
from datetime import datetime, date

# ── Config ────────────────────────────────────────────────────
API_KEY   = os.environ.get("ANTHROPIC_API_KEY", "")
API_URL   = "https://api.anthropic.com/v1/messages"
MODEL     = "claude-opus-4-8"
MAX_TURNS = 15
LOG_PATH  = "llm_logs/example_run.md"

SAMPLE_TASKS = [
    {
        "name": "Write EAG Assignment 3 report",
        "deadline": "2026-12-27",
        "complexity": 4,
        "importance": 5,
        "description": "Document the agentic plugin implementation with examples"
    },
    {
        "name": "Review teammate's pull request",
        "deadline": "2026-12-29",
        "complexity": 2,
        "importance": 3,
        "description": "Code review for the data pipeline module"
    },
    {
        "name": "Prepare research paper outline",
        "deadline": "2027-01-10",
        "complexity": 3,
        "importance": 4,
        "description": "Outline for the NLP paper submission"
    },
    {
        "name": "Update project documentation",
        "deadline": "",
        "complexity": 2,
        "importance": 2,
        "description": "README and inline comments"
    }
]

# ── Tool definitions (mirrors tools.js) ──────────────────────
TOOL_DEFINITIONS = [
    {
        "name": "get_current_datetime",
        "description": (
            "Get the current date and time. Always call this FIRST to know today's date "
            "before calculating deadline gaps. The LLM cannot know the real current date "
            "without this tool."
        ),
        "input_schema": {"type": "object", "properties": {}, "required": []}
    },
    {
        "name": "calculate_priority_score",
        "description": (
            "Calculate a deterministic priority score (0–100) for a task using a weighted "
            "formula based on urgency (deadline proximity), importance, and complexity. "
            "Call this for EVERY task — do not guess scores."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "task_name":     {"type": "string", "description": "Name of the task"},
                "deadline_days": {"type": "number", "description": "Days remaining (negative = overdue, 999 = no deadline)"},
                "complexity":    {"type": "number", "description": "1 (trivial) to 5 (extremely hard)"},
                "importance":    {"type": "number", "description": "1 (low) to 5 (critical)"}
            },
            "required": ["task_name", "deadline_days", "complexity", "importance"]
        }
    },
    {
        "name": "research_task_context",
        "description": (
            "Fetch real-world context, typical time estimates, and productivity tips for a "
            "task type. Use for 1–2 of the most complex or ambiguous tasks."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "task_description": {"type": "string", "description": "e.g. 'write technical report'"}
            },
            "required": ["task_description"]
        }
    }
]

# ── Tool implementations (mirrors tools.js) ──────────────────

def get_current_datetime():
    now = datetime.now()
    return {
        "iso_datetime":    now.isoformat(),
        "formatted_date":  now.strftime("%A, %B %d, %Y"),
        "formatted_time":  now.strftime("%I:%M %p"),
        "year":  now.year,
        "month": now.month,
        "day":   now.day,
        "day_of_week": now.strftime("%A"),
        "timestamp_ms": int(now.timestamp() * 1000)
    }

def calculate_priority_score(task_name, deadline_days, complexity, importance):
    urgency_map = [
        (None,  100),  # overdue
        (0,      97),
        (1,      90),
        (2,      82),
        (3,      72),
        (5,      60),
        (7,      48),
        (14,     32),
        (30,     18),
        (998,     8),
        (999,     5),  # no deadline
    ]
    urgency = 100
    if deadline_days >= 0:
        for threshold, score in urgency_map[1:]:
            if deadline_days <= threshold:
                urgency = score
                break

    imp  = min(5, max(1, importance))
    comp = min(5, max(1, complexity))

    urgency_part      = urgency * 0.45
    importance_part   = (imp / 5) * 100 * 0.40
    complexity_penalty = -(comp - 1) * 3

    score = round(min(100, max(0, urgency_part + importance_part + complexity_penalty)))

    label = ("CRITICAL" if score >= 80 else
             "HIGH"     if score >= 60 else
             "MEDIUM"   if score >= 40 else "LOW")
    badge = {"CRITICAL": "🔴", "HIGH": "🟠", "MEDIUM": "🟡", "LOW": "🟢"}[label]

    return {
        "task_name": task_name,
        "priority_score": score,
        "priority_label": label,
        "badge": badge,
        "breakdown": {
            "urgency_score": urgency,
            "urgency_contribution": round(urgency_part),
            "importance_contribution": round(importance_part),
            "complexity_penalty": complexity_penalty,
            "formula": (
                f"({round(urgency_part)} urgency) + "
                f"({round(importance_part)} importance) + "
                f"({complexity_penalty} complexity adj) = {score}"
            )
        },
        "summary": (
            f"{badge} {label} ({score}/100) — "
            + (f"⚠️ OVERDUE by {abs(deadline_days)} days" if deadline_days < 0
               else "No deadline" if deadline_days >= 999
               else f"{deadline_days} days left")
        )
    }

def research_task_context(task_description):
    heuristics_db = [
        {
            "kw": ["report", "write", "document", "draft", "essay", "paper"],
            "typical_duration": "2–4 hours",
            "tips": ["Create outline before writing", "Use templates", "Review in a separate session"],
            "approach": "outline → draft → review → finalize"
        },
        {
            "kw": ["code", "develop", "program", "implement", "build", "debug"],
            "typical_duration": "3–8 hours",
            "tips": ["Write tests first (TDD)", "Break into small functions", "Commit frequently"],
            "approach": "spec → design → implement → test → document"
        },
        {
            "kw": ["meeting", "call", "presentation", "present", "demo"],
            "typical_duration": "30–60 min (+ 1–2 h prep)",
            "tips": ["Prepare agenda ahead", "Set hard time limits", "Send materials in advance"],
            "approach": "agenda prep → materials → rehearsal → meeting"
        },
        {
            "kw": ["research", "analysis", "analyze", "investigate", "study", "outline"],
            "typical_duration": "3–6 hours",
            "tips": ["Define scope upfront", "Use credible sources only", "Take structured notes"],
            "approach": "scope → gather data → analyze → synthesize → present"
        },
        {
            "kw": ["review", "proofread", "check", "audit"],
            "typical_duration": "1–2 hours",
            "tips": ["Use a checklist", "Take breaks to stay sharp", "Review with fresh eyes"],
            "approach": "first pass → detailed review → corrections → final check"
        },
    ]

    desc = task_description.lower()
    matched = None
    for entry in heuristics_db:
        if any(k in desc for k in entry["kw"]):
            matched = entry
            break
    if not matched:
        matched = {
            "typical_duration": "1–3 hours (estimate)",
            "tips": ["Break into smaller subtasks", "Use Pomodoro technique", "Define 'done' criteria upfront"],
            "approach": "break into small steps → tackle one at a time"
        }

    return {
        "source": "Built-in productivity database",
        "found": True,
        "typical_duration": matched["typical_duration"],
        "productivity_tips": matched["tips"],
        "suggested_approach": matched["approach"]
    }

def execute_tool(name, inp):
    if name == "get_current_datetime":
        return get_current_datetime()
    elif name == "calculate_priority_score":
        return calculate_priority_score(
            inp["task_name"], inp["deadline_days"], inp["complexity"], inp["importance"]
        )
    elif name == "research_task_context":
        return research_task_context(inp["task_description"])
    else:
        raise ValueError(f'Unknown tool: "{name}". Available: get_current_datetime, calculate_priority_score, research_task_context')

# ── Claude API call ───────────────────────────────────────────

def call_claude(messages, system_prompt):
    payload = json.dumps({
        "model": MODEL,
        "max_tokens": 4096,
        "system": system_prompt,
        "tools": TOOL_DEFINITIONS,
        "messages": messages
    }).encode("utf-8")

    req = urllib.request.Request(
        API_URL,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "x-api-key": API_KEY,
            "anthropic-version": "2023-06-01"
        }
    )
    with urllib.request.urlopen(req) as resp:
        return json.loads(resp.read().decode("utf-8"))

# ── Agentic loop ──────────────────────────────────────────────

def run_agent(tasks):
    system_prompt = """You are a systematic task prioritization agent. Your job is to rank a list of tasks by priority.

MANDATORY STEPS — follow in order:
1. Call get_current_datetime to know today's exact date.
2. For each task, compute days_until_deadline = deadline date − today (negative if overdue, 999 if no deadline).
3. Call calculate_priority_score for EVERY task — never skip one.
4. For the 1–2 most complex or ambiguous tasks, call research_task_context for extra context.
5. Output a final ranked list (highest priority first).

FINAL ANSWER FORMAT:
## Priority Ranking

**Rank 1 — [Task Name]** [badge] [label] (score: XX/100)
Reasoning: <1–2 sentences>

**Rank 2 — …**
…

**Summary:** <one sentence naming the single most urgent action right now>"""

    task_text = "\n\n".join([
        f'Task {i+1}: "{t["name"]}"\n'
        f'  {"Deadline: " + t["deadline"] if t["deadline"] else "No deadline"}\n'
        f'  Complexity: {t["complexity"]}/5\n'
        f'  Importance: {t["importance"]}/5'
        + (f'\n  Notes: {t["description"]}' if t.get("description") else "")
        for i, t in enumerate(tasks)
    ])

    user_msg = (
        f"Please analyze and prioritize these {len(tasks)} task(s):\n\n"
        f"{task_text}\n\nReturn a full priority ranking with reasoning."
    )

    messages  = [{"role": "user", "content": user_msg}]
    log_steps = []

    print(f"\n{'='*60}")
    print("USER INPUT")
    print('='*60)
    print(user_msg)

    for turn in range(MAX_TURNS):
        print(f"\n{'─'*60}")
        print(f"🧠 CLAUDE — Turn {turn + 1}")
        print('─'*60)

        response = call_claude(messages, system_prompt)

        text_parts = " ".join(
            b["text"] for b in response["content"] if b["type"] == "text"
        ).strip()
        if text_parts:
            print(f"[Text] {text_parts[:800]}{'...' if len(text_parts) > 800 else ''}")

        log_steps.append({
            "turn": turn + 1,
            "type": "llm_response",
            "stop_reason": response["stop_reason"],
            "text": text_parts,
            "tool_calls": []
        })

        if response["stop_reason"] == "end_turn":
            print("\n✅ Agent finished.")
            return text_parts, log_steps

        if response["stop_reason"] == "tool_use":
            messages.append({"role": "assistant", "content": response["content"]})
            tool_results = []

            for block in response["content"]:
                if block["type"] != "tool_use":
                    continue

                print(f"\n🔧 Tool Call: {block['name']}")
                print(f"   Input: {json.dumps(block['input'], indent=2)}")

                try:
                    result = execute_tool(block["name"], block["input"])
                    print(f"✅ Result: {json.dumps(result, indent=2)}")
                except Exception as e:
                    result = {"error": str(e)}
                    print(f"❌ Error: {e}")

                log_steps[-1]["tool_calls"].append({
                    "tool": block["name"],
                    "input": block["input"],
                    "result": result
                })
                tool_results.append({
                    "type": "tool_result",
                    "tool_use_id": block["id"],
                    "content": json.dumps(result)
                })

            messages.append({"role": "user", "content": tool_results})
        else:
            # Any other stop_reason (e.g. max_tokens) ends the run without a final answer
            print(f"\n❌ Stopped early (stop_reason: {response['stop_reason']}).")
            return f"Stopped early (stop_reason: {response['stop_reason']}).", log_steps

    return f"Reached the {MAX_TURNS}-turn limit without a final answer.", log_steps

# ── Log formatter ─────────────────────────────────────────────

def format_log_md(tasks, final_result, steps):
    today = date.today().strftime("%Y-%m-%d")
    lines = [
        f"# LLM Log — Example Run ({today})\n",
        "## Input Tasks\n",
    ]
    for i, t in enumerate(tasks, 1):
        dl = t["deadline"] if t["deadline"] else "No deadline"
        lines.append(
            f"**Task {i}:** {t['name']}  \n"
            f"Deadline: {dl} | Complexity: {t['complexity']}/5 | Importance: {t['importance']}/5  \n"
            + (f"Notes: {t['description']}\n\n" if t.get("description") else "\n")
        )

    lines.append("---\n\n## Agent Reasoning Chain\n")

    for step in steps:
        lines.append(f"### Turn {step['turn']} — Claude ({step['stop_reason']})\n")
        if step["text"]:
            lines.append(f"**LLM Response:**\n```\n{step['text']}\n```\n")
        for tc in step["tool_calls"]:
            lines.append(f"**Tool Call:** `{tc['tool']}`\n")
            lines.append(f"Input:\n```json\n{json.dumps(tc['input'], indent=2)}\n```\n")
            lines.append(f"Result:\n```json\n{json.dumps(tc['result'], indent=2)}\n```\n")

    lines += [
        "---\n\n## Final Result\n\n",
        final_result,
        "\n\n---\n\n## Tools Used\n\n",
        "| Tool | Used for |\n",
        "|---|---|\n",
        "| `get_current_datetime` | Get today's date to compute deadline gaps |\n",
        "| `calculate_priority_score` | Score each task with deterministic formula |\n",
        "| `research_task_context` | Get context/tips for complex tasks |\n",
    ]
    return "".join(lines)

# ── Main ──────────────────────────────────────────────────────

if __name__ == "__main__":
    if not API_KEY:
        print("ERROR: ANTHROPIC_API_KEY environment variable is not set.")
        print("Usage: set ANTHROPIC_API_KEY=sk-ant-... && python test_agent.py")
        sys.exit(1)

    print(f"Running agent with {len(SAMPLE_TASKS)} sample tasks using model {MODEL}...")

    final_result, steps = run_agent(SAMPLE_TASKS)

    # Write log file
    os.makedirs("llm_logs", exist_ok=True)
    log_md = format_log_md(SAMPLE_TASKS, final_result, steps)
    log_path = os.path.join(os.path.dirname(__file__), LOG_PATH)
    os.makedirs(os.path.dirname(log_path), exist_ok=True)
    with open(log_path, "w", encoding="utf-8") as f:
        f.write(log_md)

    print(f"\n\nLog saved to: {log_path}")
    print("\n" + "="*60)
    print("FINAL RESULT")
    print("="*60)
    print(final_result)
