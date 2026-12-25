// ============================================================
// STATE
// ============================================================

let tasks = [];
let taskCounter = 0;
let apiKey = "";

// ============================================================
// INIT
// ============================================================

document.addEventListener("DOMContentLoaded", async () => {
  const saved = await chrome.storage.local.get("anthropic_api_key");
  if (saved.anthropic_api_key) {
    apiKey = saved.anthropic_api_key;
    document.getElementById("api-key").value = "•".repeat(24);
    document.getElementById("key-status").textContent = "✓ Key loaded";
  }

  // Start with one blank task
  addTask();
  updateRunButton();
});

// ============================================================
// API KEY
// ============================================================

document.getElementById("save-key").addEventListener("click", async () => {
  const val = document.getElementById("api-key").value.trim();
  if (!val || /^•+$/.test(val)) return;

  apiKey = val;
  await chrome.storage.local.set({ anthropic_api_key: val });
  document.getElementById("api-key").value = "•".repeat(24);

  const status = document.getElementById("key-status");
  status.textContent = "✓ Saved!";
  setTimeout(() => { status.textContent = ""; }, 2000);

  updateRunButton();
});

document.getElementById("toggle-api").addEventListener("click", () => {
  const content = document.getElementById("api-content");
  const btn = document.getElementById("toggle-api");
  const hidden = content.style.display === "none";
  content.style.display = hidden ? "flex" : "none";
  btn.textContent = hidden ? "▼" : "▶";
});

// ============================================================
// TASK MANAGEMENT
// ============================================================

function addTask() {
  const id = ++taskCounter;
  const tpl = document.getElementById("task-template");
  const clone = tpl.content.cloneNode(true);
  const item = clone.querySelector(".task-item");
  item.dataset.id = id;

  // Slider live-update labels
  const compSlider = item.querySelector(".task-complexity");
  const compVal    = item.querySelector(".complexity-val");
  compSlider.addEventListener("input", () => { compVal.textContent = compSlider.value; syncTask(id); });

  const impSlider = item.querySelector(".task-importance");
  const impVal    = item.querySelector(".importance-val");
  impSlider.addEventListener("input", () => { impVal.textContent = impSlider.value; syncTask(id); });

  // Other field changes
  item.querySelector(".task-name").addEventListener("input", () => { syncTask(id); updateRunButton(); });
  item.querySelector(".task-deadline").addEventListener("change", () => syncTask(id));
  item.querySelector(".task-notes").addEventListener("input", () => syncTask(id));

  // Remove
  item.querySelector(".btn-remove").addEventListener("click", () => {
    tasks = tasks.filter(t => t.id !== id);
    item.remove();
    updateRunButton();
  });

  document.getElementById("tasks-list").appendChild(clone);

  tasks.push({ id, name: "", deadline: "", complexity: 3, importance: 3, description: "" });
}

function syncTask(id) {
  const item = document.querySelector(`.task-item[data-id="${id}"]`);
  const task = tasks.find(t => t.id === id);
  if (!item || !task) return;
  task.name        = item.querySelector(".task-name").value.trim();
  task.deadline    = item.querySelector(".task-deadline").value;
  task.complexity  = parseInt(item.querySelector(".task-complexity").value, 10);
  task.importance  = parseInt(item.querySelector(".task-importance").value, 10);
  task.description = item.querySelector(".task-notes").value.trim();
}

document.getElementById("add-task").addEventListener("click", addTask);

function updateRunButton() {
  const btn = document.getElementById("run-agent");
  const hasTask = tasks.some(t => t.name.length > 0);
  btn.disabled = !hasTask || !apiKey;
}

// ============================================================
// RUN AGENT
// ============================================================

document.getElementById("run-agent").addEventListener("click", async () => {
  tasks.forEach(t => syncTask(t.id));
  const validTasks = tasks.filter(t => t.name.length > 0);
  if (!validTasks.length) return;

  // Reset UI
  const reasoningSec = document.getElementById("reasoning-section");
  const resultSec    = document.getElementById("result-section");
  reasoningSec.classList.remove("hidden");
  resultSec.classList.add("hidden");
  document.getElementById("reasoning-log").innerHTML = "";
  document.getElementById("final-result").textContent = "";

  const btn = document.getElementById("run-agent");
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Analyzing…';

  try {
    const agent = new TaskPrioritizerAgent(apiKey);
    const outcome = await agent.run(validTasks, onStep);
    if (outcome.success) {
      resultSec.classList.remove("hidden");
    } else {
      appendStep({ type: "error", text: outcome.result });
    }
  } catch (err) {
    appendStep({ type: "error", text: `Fatal error: ${err.message}` });
  } finally {
    btn.disabled = false;
    btn.innerHTML = "⚡ Prioritize Tasks";
    updateRunButton();
  }
});

// ============================================================
// STEP RENDERING
// ============================================================

function onStep(step) {
  const log = document.getElementById("reasoning-log");

  if (step.type === "complete") {
    document.getElementById("final-result").innerHTML = renderMarkdown(step.text);
    // Also show a small "Done" marker in the log
    appendStep({ type: "info-done", text: "Agent finished — see result below." });
    log.scrollTop = log.scrollHeight;
    return;
  }

  appendStep(step);
  log.scrollTop = log.scrollHeight;
}

function appendStep(step) {
  const log = document.getElementById("reasoning-log");
  const div = document.createElement("div");
  div.className = "step-item " + cssClassFor(step.type);

  let label = labelFor(step.type, step);
  let content = step.text || "";

  // For tool calls, show the input JSON prettily
  if (step.type === "tool_call" && step.input) {
    content = `Input: ${JSON.stringify(step.input, null, 2)}`;
  }

  // For tool results, truncate long JSON
  if (step.type === "tool_result" && step.result) {
    const json = JSON.stringify(step.result, null, 2);
    content = json.length > 500 ? json.slice(0, 500) + "\n…(truncated)" : json;
  }

  // LLM responses: truncate very long text
  if (step.type === "llm_response" && content.length > 600) {
    content = content.slice(0, 600) + "\n…";
  }

  div.innerHTML = `<div class="step-label">${label}</div><div class="step-content">${escHtml(content)}</div>`;
  log.appendChild(div);
}

function cssClassFor(type) {
  switch (type) {
    case "llm_thinking":
    case "llm_response":    return "step-llm";
    case "tool_call":       return "step-tool-call";
    case "tool_result":     return "step-tool-result";
    case "tool_error":      return "step-tool-error";
    case "error":           return "step-tool-error";
    default:                return "step-info";
  }
}

function labelFor(type, step) {
  switch (type) {
    case "start":        return "🚀 Start";
    case "llm_thinking": return `🧠 Claude — Turn ${(step.iteration ?? 0) + 1}`;
    case "llm_response": return "💬 Claude Response";
    case "tool_call":    return `🔧 Tool Call › ${step.tool}`;
    case "tool_result":  return `✅ Tool Result › ${step.tool}`;
    case "tool_error":   return `❌ Tool Error › ${step.tool}`;
    case "error":        return "❌ Error";
    case "info-done":    return "🎉 Done";
    default:             return "ℹ️ Info";
  }
}

// Minimal markdown for the final answer: "## headings" and **bold**.
// The text is HTML-escaped first, so only these tags can reach the page.
function renderMarkdown(text) {
  return escHtml(text)
    .replace(/^#{1,6}[ \t]+(.+)$/gm, '<span class="md-heading">$1</span>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
