import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConfig, type Config } from "./config.js";
import { DecisionCache } from "./cache.js";
import { JsonlLog, type LogRecord } from "./log.js";
import { isGateTarget, serializeInput, preview, hashInput, matchAny } from "./tools.js";
import { judge } from "./judge.js";
import { extractRecentPrompt } from "./prompt.js";
import { registerCommands, type ExtensionState } from "./commands.js";

export default function (pi: ExtensionAPI) {
	let cfg: Config | null = null;
	let cache: DecisionCache = new DecisionCache(10 * 60 * 1000);
	let log: JsonlLog | null = null;

	const state: ExtensionState = {
		enabled: true,
		stats: { approve: 0, deny: 0, cached: 0, errors: 0, allowlist: 0, blocklist: 0 },
	};

	const getCfg = (): Config => cfg ?? ({} as Config);
	const getCache = (): DecisionCache => cache;
	const getLog = (): JsonlLog | null => log;

	pi.on("session_start", async (_event, ctx) => {
		cfg = await loadConfig(ctx.cwd);
		state.enabled = cfg.enabled;
		cache = new DecisionCache(cfg.cacheTtlMs);
		log = new JsonlLog(cfg.log.file, cfg.log.rotate);
		if (cfg.notify) {
			ctx.ui.notify(
				`pi-auto-approve loaded (model=${cfg.judge.model}, tools=[${cfg.tools.join(", ")}])`,
				"info",
			);
		}
	});

	pi.on("session_shutdown", async () => {
		// Flush is implicit: JsonlLog appends synchronously through its queue.
		// Nothing to close, but keep the hook for future cleanup.
	});

	pi.on("tool_call", async (event, ctx) => {
		if (!cfg || !state.enabled) return undefined;

		const toolName = event.toolName;
		if (!isGateTarget(toolName, cfg.tools)) return undefined;

		const input = (event.input ?? {}) as Record<string, unknown>;
		const serialized = serializeInput(toolName, input);
		const maskedFull = preview(serialized, 2000);
		const maskedShort = preview(serialized, 200);
		const inputHash = hashInput(serialized);

		// 1. Blocklist always wins, even over the LLM.
		const blockHit = matchAny(serialized, cfg.blocklist);
		if (blockHit) {
			state.stats.blocklist++;
			writeLog(ctx, toolName, inputHash, maskedShort, "blocklist", `blocklist pattern: /${blockHit.source}/`, true, undefined, undefined);
			if (cfg.notify) ctx.ui.notify(`[blocklist] ${toolName}: blocked by /${blockHit.source}/`, "warning");
			return { block: true, reason: `Blocked by blocklist (/${blockHit.source}/)` };
		}

		// 2. Allowlist short-circuits to approve.
		const allowHit = matchAny(serialized, cfg.allowlist);
		if (allowHit) {
			state.stats.allowlist++;
			writeLog(ctx, toolName, inputHash, maskedShort, "allowlist", `allowlist pattern: /${allowHit.source}/`, true, undefined, undefined);
			return undefined;
		}

		// 3. Cache hit.
		const cached = cache.get(inputHash);
		if (cached) {
			state.stats.cached++;
			if (cached.decision === "deny") {
				state.stats.deny++;
				writeLog(ctx, toolName, inputHash, maskedShort, "deny", `${cached.reason} (cached)`, true, cfg.judge.model, undefined);
				if (cfg.notify) ctx.ui.notify(`[deny/cached] ${toolName}: ${cached.reason}`, "warning");
				return { block: true, reason: cached.reason };
			}
			writeLog(ctx, toolName, inputHash, maskedShort, "approve", `${cached.reason} (cached)`, true, cfg.judge.model, undefined);
			return undefined;
		}

		// 4. Ask the judge LLM.
		const recentPrompt = extractRecentPrompt(ctx);
		const result = await judge(
			{ tool: toolName, inputPreview: maskedFull, cwd: ctx.cwd, recentPrompt },
			cfg,
			ctx.signal,
		);

		if (!result.ok) state.stats.errors++;
		cache.set(inputHash, result.decision, result.reason);

		const decisionLabel: LogRecord["decision"] = result.ok ? result.decision : "fallback";
		const inputPreviewForLog = cfg.log.includeInput === "full" ? maskedFull : maskedShort;
		writeLog(ctx, toolName, inputHash, inputPreviewForLog, decisionLabel, result.reason, false, cfg.judge.model, result.latencyMs);

		if (cfg.notify) {
			const lvl = result.decision === "deny" ? "warning" : "info";
			ctx.ui.notify(`[${result.decision}] ${toolName}: ${result.reason}`, lvl);
		}

		if (result.decision === "deny") {
			state.stats.deny++;
			return { block: true, reason: result.reason };
		}
		state.stats.approve++;
		return undefined;
	});

	function writeLog(
		ctx: ExtensionContext,
		tool: string,
		inputHash: string,
		maskedShort: string,
		decision: LogRecord["decision"],
		reason: string,
		cached: boolean,
		model: string | undefined,
		latencyMs: number | undefined,
	): void {
		if (!cfg?.log.enabled || !log) return;
		const includeInput = cfg.log.includeInput;
		const inputPreviewField = includeInput === "hash" ? "" : maskedShort;
		log.append({
			ts: new Date().toISOString(),
			sessionId: ctx.sessionManager?.getSessionFile(),
			cwd: ctx.cwd,
			tool,
			inputHash,
			inputPreview: inputPreviewField,
			decision,
			reason,
			judgeModel: model,
			judgeLatencyMs: latencyMs,
			cached,
		});
	}

	registerCommands(pi, getCfg, getCache, getLog, state);
}

// Re-export public types for consumers that want to typecheck tool_call events.
export type { Config } from "./config.js";
export type { LogRecord } from "./log.js";
export type { JudgeResult } from "./judge.js";
