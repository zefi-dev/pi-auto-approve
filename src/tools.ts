import { createHash } from "node:crypto";

export type ToolInput = Record<string, unknown>;

export function isGateTarget(toolName: string, tools: string[]): boolean {
	return tools.includes(toolName);
}

/**
 * Serialize a tool input into a stable string used for hashing, matching,
 * and previewing. Object/array values are JSON-stringified.
 */
export function serializeInput(toolName: string, input: ToolInput): string {
	const parts: string[] = [`tool=${toolName}`];
	const entries = Object.entries(input ?? {});
	entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	for (const [k, v] of entries) {
		let val: string;
		if (typeof v === "string") val = v;
		else if (v === undefined || v === null) val = "";
		else {
			try {
				val = JSON.stringify(v);
			} catch {
				val = String(v);
			}
		}
		parts.push(`${k}=${val}`);
	}
	return parts.join("\n");
}

const SENSITIVE_PATTERNS: Array<{ re: RegExp; repl: string }> = [
	// api_key=..., API-KEY: ..., apiKey: ...
	{ re: /(api[_-]?key\s*[:=]\s*)["']?[A-Za-z0-9\-_]{8,}["']?/gi, repl: "$1<REDACTED>" },
	// Bearer <token>
	{ re: /(bearer\s+)[A-Za-z0-9\-_.]{8,}/gi, repl: "$1<REDACTED>" },
	// password=... / password: ...
	{ re: /(password\s*[:=]\s*)["']?[^\s"']{4,}["']?/gi, repl: "$1<REDACTED>" },
	// token=...
	{ re: /(token\s*[:=]\s*)["']?[A-Za-z0-9\-_]{8,}["']?/gi, repl: "$1<REDACTED>" },
	// OpenAI-style keys
	{ re: /\bsk-[A-Za-z0-9]{10,}/g, repl: "sk-<REDACTED>" },
	// AWS-style keys
	{ re: /\bAKIA[0-9A-Z]{12,}/g, repl: "AKIA<REDACTED>" },
	// private key headers
	{ re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, repl: "<REDACTED KEY>" },
];

export function mask(s: string): string {
	let out = s;
	for (const { re, repl } of SENSITIVE_PATTERNS) {
		out = out.replace(re, repl);
	}
	return out;
}

export function hashInput(s: string): string {
	return createHash("sha256").update(s).digest("hex").slice(0, 16);
}

export function preview(s: string, max = 200): string {
	const m = mask(s);
	return m.length > max ? m.slice(0, max) + "…" : m;
}

/**
 * Returns the first matching pattern, or null.
 */
export function matchAny(s: string, patterns: RegExp[]): RegExp | null {
	for (const p of patterns) {
		// Reset lastIndex in case a pattern has the global flag.
		p.lastIndex = 0;
		if (p.test(s)) return p;
	}
	return null;
}
