import type { Config } from "./config.js";
import type { JudgeInput } from "./prompt.js";
import { buildSystemPrompt, buildUserPrompt } from "./prompt.js";

export type JudgeResult = {
	decision: "approve" | "deny";
	reason: string;
	latencyMs: number;
	ok: boolean;
};

function parseJudgeResponse(text: string):
	| { ok: true; decision: "approve" | "deny"; reason: string }
	| { ok: false; reason: string } {
	// Find the first {...} block in case the model wraps JSON in prose/fences.
	const match = text.match(/\{[\s\S]*?\}/);
	if (!match) {
		return { ok: false, reason: "judge returned non-JSON response" };
	}
	try {
		const obj = JSON.parse(match[0]) as { decision?: unknown; reason?: unknown };
		const d = String(obj.decision ?? "").toLowerCase().trim();
		if (d !== "approve" && d !== "deny") {
			return { ok: false, reason: "judge returned invalid decision" };
		}
		const reason = String(obj.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
		return { ok: true, decision: d, reason: reason || (d === "approve" ? "approved by judge" : "denied by judge") };
	} catch {
		return { ok: false, reason: "judge JSON parse failed" };
	}
}

function fallbackDecision(cfg: Config): "approve" | "deny" {
	return cfg.fallback === "allow" ? "approve" : "deny";
}

/**
 * Call an OpenAI-compatible /chat/completions endpoint and ask it to approve
 * or deny the tool call. Honors parent abort signal and a per-call timeout.
 * On any failure (network, HTTP, parse, timeout) returns the fallback policy.
 */
export async function judge(
	input: JudgeInput,
	cfg: Config,
	parentSignal?: AbortSignal,
): Promise<JudgeResult> {
	const start = Date.now();
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), cfg.judge.timeoutMs);
	const onParentAbort = () => controller.abort();
	parentSignal?.addEventListener("abort", onParentAbort, { once: true });

	try {
		const url = cfg.judge.baseUrl.replace(/\/+$/, "") + "/chat/completions";
		const headers: Record<string, string> = { "content-type": "application/json" };
		if (cfg.judge.apiKey) headers.authorization = `Bearer ${cfg.judge.apiKey}`;

		const res = await fetch(url, {
			method: "POST",
			headers,
			signal: controller.signal,
			body: JSON.stringify({
				model: cfg.judge.model,
				temperature: cfg.judge.temperature,
				response_format: { type: "json_object" },
				messages: [
					{ role: "system", content: buildSystemPrompt() },
					{ role: "user", content: buildUserPrompt(input) },
				],
			}),
		});

		if (!res.ok) {
			const body = await res.text().catch(() => "");
			return {
				decision: fallbackDecision(cfg),
				reason: `judge HTTP ${res.status}: ${body.slice(0, 200)}`,
				latencyMs: Date.now() - start,
				ok: false,
			};
		}

		const data = (await res.json()) as {
			choices?: Array<{ message?: { content?: string } }>;
		};
		const text = data?.choices?.[0]?.message?.content ?? "";
		if (!text) {
			return {
				decision: fallbackDecision(cfg),
				reason: "judge returned empty response",
				latencyMs: Date.now() - start,
				ok: false,
			};
		}
		const parsed = parseJudgeResponse(text);
		if (!parsed.ok) {
			return {
				decision: fallbackDecision(cfg),
				reason: parsed.reason,
				latencyMs: Date.now() - start,
				ok: false,
			};
		}
		return { decision: parsed.decision, reason: parsed.reason, latencyMs: Date.now() - start, ok: true };
	} catch (err: unknown) {
		const aborted = err instanceof Error && err.name === "AbortError";
		return {
			decision: fallbackDecision(cfg),
			reason: aborted
				? "judge timed out or was aborted"
				: `judge error: ${err instanceof Error ? err.message : String(err)}`,
			latencyMs: Date.now() - start,
			ok: false,
		};
	} finally {
		clearTimeout(timeout);
		parentSignal?.removeEventListener("abort", onParentAbort);
	}
}
