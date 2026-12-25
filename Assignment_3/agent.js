// ============================================================
// AGENTIC LOOP
// Each iteration sends the full conversation history to Claude.
// Claude decides which tools to call; we execute them and loop.
// ============================================================

class TaskPrioritizerAgent {
  constructor(apiKey) {
    this.apiKey = apiKey;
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

    this.messages = [{ role: "user", content: userMessage }];
    this.stepLog = [];

    onStep({ type: "start", text: `Starting analysis of ${tasks.length} task(s)…` });

    for (let turn = 0; turn < 15; turn++) {
      onStep({ type: "llm_thinking", iteration: turn, text: `Calling Claude (turn ${turn + 1})…` });

      let response;
      try {
        response = await this._callClaude(systemPrompt);
      } catch (err) {
        onStep({ type: "error", text: `API error: ${err.message}` });
        throw err;
      }

      // Surface any text the model produced alongside tool calls
      const textParts = response.content
        .filter(c => c.type === "text")
        .map(c => c.text)
        .join("\n")
        .trim();

      if (textParts) {
        onStep({ type: "llm_response", text: textParts });
      }

      // ── Final answer ──────────────────────────────────────
      if (response.stop_reason === "end_turn") {
        onStep({ type: "complete", text: textParts || "Analysis complete." });
        return { success: true, result: textParts, steps: this.stepLog };
      }

      // ── Tool calls ────────────────────────────────────────
      if (response.stop_reason === "tool_use") {
        this.messages.push({ role: "assistant", content: response.content });

        const toolUses = response.content.filter(c => c.type === "tool_use");
        const toolResults = [];

        for (const tu of toolUses) {
          onStep({
            type: "tool_call",
            tool: tu.name,
            input: tu.input,
            text: `Calling tool: ${tu.name}`
          });

          let result;
          try {
            result = await executeTool(tu.name, tu.input);
            onStep({ type: "tool_result", tool: tu.name, result, text: `${tu.name} returned` });
          } catch (err) {
            result = { error: err.message };
            onStep({ type: "tool_error", tool: tu.name, text: `Tool error: ${err.message}` });
          }

          this.stepLog.push({ tool: tu.name, input: tu.input, result });

          toolResults.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: JSON.stringify(result)
          });
        }

        this.messages.push({ role: "user", content: toolResults });
      } else {
        // Any other stop_reason (e.g. max_tokens) ends the run without a final answer
        const reason = response.stop_reason === "max_tokens"
          ? "Claude's reply hit the max_tokens limit before it finished."
          : `Claude stopped unexpectedly (stop_reason: ${response.stop_reason}).`;
        return { success: false, result: reason, steps: this.stepLog };
      }
    }

    return { success: false, result: "Reached the 15-turn limit without a final answer.", steps: this.stepLog };
  }

  async _callClaude(systemPrompt) {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({
        model: "claude-opus-4-8",
        max_tokens: 4096,
        system: systemPrompt,
        tools: TOOL_DEFINITIONS,
        messages: this.messages
      })
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: { message: resp.statusText } }));
      throw new Error(err.error?.message || `HTTP ${resp.status}`);
    }

    return resp.json();
  }
}
