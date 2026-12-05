import { createHash } from "node:crypto";
import type { Agent, AgentContext, Action, Observation } from "@wag/shared";

export interface LlmAgentOptions {
  baseUrl: string; // OpenAI-compatible, e.g. https://api.openai.com/v1
  apiKey?: string;
  model: string;
  /** hard cap on total tokens (in+out) across all calls from this agent instance; exceeded -> done */
  tokenBudget?: number;
  maxNodes?: number;
  fetchImpl?: typeof fetch;
  name?: string;
}

export class BudgetExceeded extends Error {}

/**
 * OpenAI-compatible chat agent. Observation (compact AX list) in, JSON action out.
 * UNMEASURED against any real model: only exercised against a mock server in tests.
 */
export class LlmAgent implements Agent {
  name: string;
  private cache = new Map<string, { content: string; usage: { in: number; out: number } }>();
  spent = { in: 0, out: 0 };
  calls = 0;
  cacheHits = 0;

  constructor(private o: LlmAgentOptions) {
    this.name = o.name ?? "llm";
  }

  static renderObservation(obs: Observation, maxNodes = 80): string {
    const lines = obs.nodes.slice(0, maxNodes).map((n) => {
      const st = Object.entries(n.state).filter(([, v]) => v).map(([k, v]) => (v === true ? k : `${k}=${v}`)).join(",");
      return `[${n.ref}] ${n.role} "${n.name}"${n.value ? ` value="${n.value}"` : ""}${st ? ` (${st})` : ""}`;
    });
    return `URL: ${obs.url}\nTitle: ${obs.title}\n${lines.join("\n")}`;
  }

  static parseAction(text: string): Action | null {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const a = JSON.parse(m[0]) as Record<string, unknown>;
      switch (a.type) {
        case "click": return typeof a.ref === "string" ? { type: "click", ref: a.ref } : null;
        case "type": return typeof a.ref === "string" && typeof a.text === "string"
          ? { type: "type", ref: a.ref, text: a.text, clear: a.clear !== false, submit: a.submit === true } : null;
        case "select": return typeof a.ref === "string" && typeof a.option === "string" ? { type: "select", ref: a.ref, option: a.option } : null;
        case "press": return typeof a.key === "string" ? { type: "press", key: a.key } : null;
        case "scroll": return { type: "scroll", dy: Number(a.dy) || 400 };
        case "wait": return { type: "wait", ms: Math.min(Number(a.ms) || 500, 5000) };
        case "goto": return typeof a.url === "string" ? { type: "goto", url: a.url } : null;
        case "done": return { type: "done", claim: typeof a.claim === "string" ? a.claim : undefined };
      }
    } catch { /* fallthrough */ }
    return null;
  }

  async next(ctx: AgentContext): Promise<{ action: Action; tokens?: { in: number; out: number } }> {
    const budget = this.o.tokenBudget ?? Infinity;
    if (this.spent.in + this.spent.out >= budget) {
      return { action: { type: "done", claim: "token budget exhausted" } };
    }
    const obs = await ctx.session.observe();
    const hist = ctx.history.slice(-6).map((h) => `${JSON.stringify(h.action)} -> ${h.result.ok ? "ok" : "ERR " + h.result.error?.code}`).join("\n");
    const messages = [
      { role: "system", content: 'You control a web browser. Reply with ONE JSON action and nothing else. Actions: {"type":"click","ref"} {"type":"type","ref","text"} {"type":"select","ref","option"} {"type":"press","key"} {"type":"scroll","dy"} {"type":"wait","ms"} {"type":"goto","url"} {"type":"done","claim"}. Refs come from the element list. Say done only when the task is complete.' },
      { role: "user", content: `Task: ${ctx.task.instruction}\nStep ${ctx.step + 1}/${ctx.task.maxSteps}\nRecent actions:\n${hist || "(none)"}\n\nPage:\n${LlmAgent.renderObservation(obs, this.o.maxNodes)}` },
    ];
    const body = { model: this.o.model, messages, temperature: 0 };
    const key = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    let hit = this.cache.get(key);
    if (hit) {
      this.cacheHits++;
      return this.finish(hit.content, { in: 0, out: 0 });
    }
    const f = this.o.fetchImpl ?? fetch;
    const res = await f(this.o.baseUrl.replace(/\/$/, "") + "/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = (await res.json()) as { choices: { message: { content: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    const content = j.choices?.[0]?.message?.content ?? "";
    const usage = { in: j.usage?.prompt_tokens ?? 0, out: j.usage?.completion_tokens ?? 0 };
    this.calls++;
    this.spent.in += usage.in;
    this.spent.out += usage.out;
    this.cache.set(key, { content, usage });
    return this.finish(content, usage);
  }

  private finish(content: string, usage: { in: number; out: number }) {
    const action = LlmAgent.parseAction(content) ?? ({ type: "wait", ms: 200 } as Action);
    return { action, tokens: usage };
  }
}
