// ============================================================
// TOOL DEFINITIONS — Schemas sent to the Azure OpenAI API
// (Chat Completions "function" tool format)
// ============================================================

const TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "get_current_datetime",
      description: "Get the current date and time. Always call this FIRST to know today's date before calculating deadline gaps. The LLM cannot know the real current date without this tool.",
      parameters: {
        type: "object",
        properties: {},
        required: []
      }
    }
  },
  {
    type: "function",
    function: {
      name: "calculate_priority_score",
      description: "Calculate a deterministic priority score (0–100) for a task using a weighted formula based on urgency (deadline proximity), importance, and complexity. Call this for EVERY task — do not guess scores.",
      parameters: {
        type: "object",
        properties: {
          task_name: {
            type: "string",
            description: "Name of the task being scored"
          },
          deadline_days: {
            type: "number",
            description: "Days remaining until deadline. Negative = overdue. Use 999 for tasks with no deadline."
          },
          complexity: {
            type: "number",
            description: "Task complexity from 1 (trivial) to 5 (extremely hard)"
          },
          importance: {
            type: "number",
            description: "Task importance / impact from 1 (low) to 5 (critical)"
          }
        },
        required: ["task_name", "deadline_days", "complexity", "importance"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "research_task_context",
      description: "Fetch real-world context, typical time estimates, and productivity tips for a specific type of task. Uses Wikipedia API with a built-in productivity database as fallback. Use this for 1–2 of the most complex or ambiguous tasks.",
      parameters: {
        type: "object",
        properties: {
          task_description: {
            type: "string",
            description: "Brief description of the task type, e.g. 'write technical report', 'code review', 'data analysis'"
          }
        },
        required: ["task_description"]
      }
    }
  }
];

// ============================================================
// TOOL IMPLEMENTATIONS
// ============================================================

function get_current_datetime() {
  const now = new Date();
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  return {
    iso_datetime: now.toISOString(),
    formatted_date: `${days[now.getDay()]}, ${months[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`,
    formatted_time: now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }),
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    day_of_week: days[now.getDay()],
    timestamp_ms: now.getTime()
  };
}

function calculate_priority_score({ task_name, deadline_days, complexity, importance }) {
  if (typeof deadline_days !== "number" || typeof complexity !== "number" || typeof importance !== "number") {
    throw new Error(
      'calculate_priority_score: all numeric fields must be numbers. ' +
      'Example: {"task_name":"Report","deadline_days":3,"complexity":4,"importance":5}'
    );
  }

  // Urgency curve: exponential increase as deadline approaches
  let urgency;
  if (deadline_days < 0)      urgency = 100; // overdue
  else if (deadline_days === 0) urgency = 97;
  else if (deadline_days <= 1)  urgency = 90;
  else if (deadline_days <= 2)  urgency = 82;
  else if (deadline_days <= 3)  urgency = 72;
  else if (deadline_days <= 5)  urgency = 60;
  else if (deadline_days <= 7)  urgency = 48;
  else if (deadline_days <= 14) urgency = 32;
  else if (deadline_days <= 30) urgency = 18;
  else if (deadline_days < 999) urgency = 8;
  else                          urgency = 5;  // no deadline

  const imp = Math.min(5, Math.max(1, importance));
  const comp = Math.min(5, Math.max(1, complexity));

  // Formula weights: urgency 45%, importance 40%, complexity penalty 15%
  const urgency_part      = urgency * 0.45;
  const importance_part   = (imp / 5) * 100 * 0.40;
  const complexity_penalty = -(comp - 1) * 3;  // 0 to -12

  const score = Math.round(Math.min(100, Math.max(0, urgency_part + importance_part + complexity_penalty)));

  const label =
    score >= 80 ? "CRITICAL" :
    score >= 60 ? "HIGH" :
    score >= 40 ? "MEDIUM" : "LOW";

  const badge =
    score >= 80 ? "🔴" :
    score >= 60 ? "🟠" :
    score >= 40 ? "🟡" : "🟢";

  return {
    task_name,
    priority_score: score,
    priority_label: label,
    badge,
    breakdown: {
      urgency_score: urgency,
      urgency_contribution: Math.round(urgency_part),
      importance_contribution: Math.round(importance_part),
      complexity_penalty,
      formula: `(${Math.round(urgency_part)} urgency) + (${Math.round(importance_part)} importance) + (${complexity_penalty} complexity adj) = ${score}`
    },
    summary: `${badge} ${label} (${score}/100) — ${
      deadline_days < 0
        ? `⚠️ OVERDUE by ${Math.abs(deadline_days)} days`
        : deadline_days === 999
          ? "No deadline"
          : `${deadline_days} days left`
    }`
  };
}

async function research_task_context({ task_description }) {
  if (!task_description || task_description.trim().length === 0) {
    throw new Error(
      'research_task_context requires a non-empty task_description. ' +
      'Example: {"task_description": "write technical documentation"}'
    );
  }

  // Try Wikipedia search API (supports CORS via origin=*)
  try {
    const query = encodeURIComponent(task_description.trim());
    const url =
      `https://en.wikipedia.org/w/api.php?action=query&list=search` +
      `&srsearch=${query}&format=json&origin=*&srlimit=1`;

    const resp = await fetch(url, { headers: { Accept: "application/json" } });
    if (resp.ok) {
      const data = await resp.json();
      const hit = data.query?.search?.[0];
      if (hit) {
        const snippet = hit.snippet.replace(/<[^>]*>/g, "");
        return {
          source: "Wikipedia",
          found: true,
          title: hit.title,
          snippet,
          ...getHeuristics(task_description)
        };
      }
    }
  } catch (_) {
    // fall through to heuristics
  }

  return {
    source: "Built-in productivity database",
    found: false,
    ...getHeuristics(task_description)
  };
}

function getHeuristics(desc) {
  const d = desc.toLowerCase();
  const types = [
    {
      kw: ["report", "write", "document", "draft", "essay", "paper"],
      typical_duration: "2–4 hours",
      tips: ["Create outline before writing", "Use templates", "Review in a separate session"],
      approach: "outline → draft → review → finalize"
    },
    {
      kw: ["code", "develop", "program", "implement", "build", "debug", "fix bug"],
      typical_duration: "3–8 hours",
      tips: ["Write tests first (TDD)", "Break into small functions", "Commit frequently"],
      approach: "spec → design → implement → test → document"
    },
    {
      kw: ["meeting", "call", "presentation", "present", "demo"],
      typical_duration: "30–60 min (+ 1–2 h prep)",
      tips: ["Prepare agenda ahead", "Set hard time limits", "Send materials in advance"],
      approach: "agenda prep → materials → rehearsal → meeting"
    },
    {
      kw: ["research", "analysis", "analyze", "investigate", "study"],
      typical_duration: "3–6 hours",
      tips: ["Define scope upfront", "Use credible sources only", "Take structured notes"],
      approach: "scope → gather data → analyze → synthesize → present"
    },
    {
      kw: ["email", "reply", "respond", "message"],
      typical_duration: "15–30 minutes",
      tips: ["Batch emails 2–3×/day", "Use reply templates", "Keep replies under 5 sentences"],
      approach: "quick replies → detailed replies → follow-ups"
    },
    {
      kw: ["review", "proofread", "check", "audit"],
      typical_duration: "1–2 hours",
      tips: ["Use a checklist", "Take breaks to stay sharp", "Review with fresh eyes"],
      approach: "first pass → detailed review → corrections → final check"
    },
    {
      kw: ["design", "prototype", "wireframe", "mockup"],
      typical_duration: "2–5 hours",
      tips: ["Sketch concepts first", "Get early feedback", "Iterate in small cycles"],
      approach: "ideation → wireframe → prototype → feedback → refine"
    }
  ];

  for (const t of types) {
    if (t.kw.some(k => d.includes(k))) {
      return { typical_duration: t.typical_duration, productivity_tips: t.tips, suggested_approach: t.approach };
    }
  }

  return {
    typical_duration: "1–3 hours (estimate)",
    productivity_tips: ["Break into smaller subtasks", "Use Pomodoro technique", "Define 'done' criteria upfront"],
    suggested_approach: "break into small steps → tackle one at a time"
  };
}

// ============================================================
// DISPATCHER — called by agent.js
// ============================================================

async function executeTool(name, input) {
  switch (name) {
    case "get_current_datetime":
      return get_current_datetime();

    case "calculate_priority_score":
      if (!input.task_name || input.deadline_days === undefined || !input.complexity || !input.importance) {
        throw new Error(
          'calculate_priority_score requires: task_name, deadline_days, complexity, importance. ' +
          'Example: {"task_name":"Report","deadline_days":3,"complexity":3,"importance":4}'
        );
      }
      return calculate_priority_score(input);

    case "research_task_context":
      if (!input.task_description) {
        throw new Error(
          'research_task_context requires: task_description. ' +
          'Example: {"task_description":"write technical documentation"}'
        );
      }
      return await research_task_context(input);

    default:
      throw new Error(
        `Unknown tool: "${name}". Available tools: get_current_datetime, calculate_priority_score, research_task_context`
      );
  }
}
