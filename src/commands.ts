import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Config } from "./config.js";
import type { DecisionCache } from "./cache.js";
import type { JsonlLog } from "./log.js";

export type ExtensionState = {
	enabled: boolean;
	stats: {
		approve: number;
		deny: number;
		cached: number;
		errors: number;
		allowlist: number;
		blocklist: number;
	};
};

export function registerCommands(
	pi: ExtensionAPI,
	getCfg: () => Config,
	getCache: () => DecisionCache,
	getLog: () => JsonlLog | null,
	state: ExtensionState,
): void {
	pi.registerCommand("approve-status", {
		description: "Show pi-auto-approve status and decision stats",
		handler: async (_args, ctx) => {
			const cfg = getCfg();
			const s = state.stats;
			const line =
				`pi-auto-approve: ${state.enabled ? "ON" : "OFF"} | ` +
				`judge=${cfg.judge.model} | ` +
				`cache=${getCache().size()} | ` +
				`approve=${s.approve} deny=${s.deny} cached=${s.cached} ` +
				`allowlist=${s.allowlist} blocklist=${s.blocklist} errors=${s.errors}`;
			ctx.ui.notify(line, "info");
		},
	});

	pi.registerCommand("approve-toggle", {
		description: "Toggle pi-auto-approve on/off (until next reload)",
		handler: async (_args, ctx) => {
			state.enabled = !state.enabled;
			ctx.ui.notify(`pi-auto-approve: ${state.enabled ? "ENABLED" : "DISABLED"}`, "info");
		},
	});

	pi.registerCommand("approve-clear-cache", {
		description: "Clear the in-memory decision cache",
		handler: async (_args, ctx) => {
			getCache().clear();
			ctx.ui.notify("Decision cache cleared", "info");
		},
	});

	pi.registerCommand("approve-log", {
		description: "Show recent auto-approve decisions. Usage: /approve-log [n] (default 20)",
		handler: async (args, ctx) => {
			const log = getLog();
			if (!log) {
				ctx.ui.notify("Logger not initialized yet", "warning");
				return;
			}
			const n = Math.max(1, Math.min(500, Number(args) || 20));
			const records = await log.tail(n);
			if (records.length === 0) {
				ctx.ui.notify("No log entries yet", "info");
				return;
			}
			// Most recent first.
			for (const r of records.reverse()) {
				const lvl = r.decision === "deny" || r.decision === "blocklist" || r.decision === "fallback" ? "warning" : "info";
				const preview = r.inputPreview.replace(/\n/g, " ").slice(0, 60);
				const cached = r.cached ? " (cached)" : "";
				const latency = typeof r.judgeLatencyMs === "number" ? ` ${r.judgeLatencyMs}ms` : "";
				ctx.ui.notify(
					`[${r.decision}${cached}${latency}] ${r.tool}: ${preview} — ${r.reason}`,
					lvl,
				);
			}
		},
	});
}
