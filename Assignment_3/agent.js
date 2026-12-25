// ============================================================
// AGENTIC LOOP
// Each iteration sends the full conversation history to the LLM
// (Azure OpenAI). The model decides which tools to call; we run
// them, append the results to the history, and loop.
// ============================================================

const MAX_TURNS = 15;

class TaskPrioritizerAgent {
  // config: { endpoint, deployment, apiKey }, as saved in the popup
  constructor(config) {
    this.config = config;
    this.messages = [];   // full conversation history sent each turn
    this.stepLog = [];    // record of every tool call + result
  }

  async run(tasks, onStep) {
    const systemPrompt = `You are a systematic task prioritization agent. Your job is to rank a list of tasks by priority.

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

**Summary:** <one sentence naming the single most urgent action right now>`;

    const taskText = tasks.map((t, i) => {
      const dl = t.deadline ? `Deadline: ${t.deadline}` : "No deadline";
      return `Task ${i + 1}: "${t.name}"
  ${dl}
  Complexity: ${t.complexity}/5
  Importance: ${t.importance}/5${t.description ? `\n  Notes: ${t.description}` : ""}`;
    }).join("\n\n");

    const userMessage =
      `Please analyze and prioritize these ${tasks.length} task(s):\n\n${taskText}\n\n` +
      `Return a full priority ranking with reasoning.`;

    this.messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage }
    ];
    this.stepLog = [];

    onStep({ type: "start", text: `Starting analysis of ${tasks.length} task(s)…` });

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      onStep({
        type: "llm_thinking",
        iteration: turn,
        text: `Calling ${this.config.deployment} (turn ${turn + 1})…`
      });

      let response;
      try {
        response = await this._callLLM();
      } catch (err) {
        onStep({ type: "error", text: `API error: ${err.message}` });
        throw err;
      }

      const choice = response.choices?.[0];
      if (!choice) {
        return { success: false, result: "The API returned no choices.", steps: this.stepLog };
      }

      const message = choice.message || {};
      const text = (message.content || "").trim();
      const toolCalls = message.tool_calls || [];

      // Surface any text the model produced alongside tool calls
      if (text) {
        onStep({ type: "llm_response", text });
      }

      // ── Tool calls ────────────────────────────────────────
      if (toolCalls.length > 0) {
        // The assistant turn goes back into the history with its tool calls,
        // followed by one "tool" message per call.
        this.messages.push({ role: "assistant", content: message.content ?? null, tool_calls: toolCalls });

        for (const tc of toolCalls) {
          const name = tc.function?.name || "(unnamed tool)";
          const rawArgs = tc.function?.arguments || "{}";

          // The model sends tool arguments as a JSON string
          let input;
          try {
            input = JSON.parse(rawArgs);
          } catch (_) {
            input = rawArgs;
          }

          onStep({ type: "tool_call", tool: name, input, text: `Calling tool: ${name}` });

          let result;
          try {
            if (typeof input !== "object" || input === null || Array.isArray(input)) {
              throw new Error(`Tool arguments must be a JSON object, got: ${String(rawArgs).slice(0, 200)}`);
            }
            result = await executeTool(name, input);
            onStep({ type: "tool_result", tool: name, result, text: `${name} returned` });
          } catch (err) {
            result = { error: err.message };
            onStep({ type: "tool_error", tool: name, text: `Tool error: ${err.message}` });
          }

          this.stepLog.push({ tool: name, input, result });

          this.messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify(result)
          });
        }
        continue;
      }

      // ── Final answer ──────────────────────────────────────
      if (choice.finish_reason === "stop") {
        onStep({ type: "complete", text: text || "Analysis complete." });
        return { success: true, result: text, steps: this.stepLog };
      }

      // ── Anything else ends the run without a final answer ─
      const reason =
        choice.finish_reason === "length"
          ? "The model's reply hit its token limit before it finished."
          : choice.finish_reason === "content_filter"
            ? "Azure's content filter blocked the model's reply."
            : `The model stopped unexpectedly (finish_reason: ${choice.finish_reason}).`;
      return { success: false, result: reason, steps: this.stepLog };
    }

    return {
      success: false,
      result: `Reached the ${MAX_TURNS}-turn limit without a final answer.`,
      steps: this.stepLog
    };
  }

  // Azure OpenAI v1 API: no api-version needed; "model" is the deployment name.
  async _callLLM() {
    const url = `${azureBaseUrl(this.config.endpoint)}/openai/v1/chat/completions`;

    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": this.config.apiKey
      },
      body: JSON.stringify({
        model: this.config.deployment,
        messages: this.messages,
        tools: TOOL_DEFINITIONS
      })
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error?.message || `HTTP ${resp.status} ${resp.statusText}`);
    }

    return resp.json();
  }
}

// Accepts the endpoint in any form the Azure portal shows it (bare host,
// trailing slash, or a full "Target URI") and keeps only https://<host>.
function azureBaseUrl(endpoint) {
  return new URL(endpoint.trim()).origin;
}
