import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";

export type Config = {
	enabled: boolean;
	judge: {
		baseUrl: string;
		apiKeyEnv: string;
		apiKey?: string;
		model: string;
		timeoutMs: number;
		temperature: number;
	};
	tools: string[];
	allowlist: RegExp[];
	blocklist: RegExp[];
	fallback: "allow" | "deny";
	cacheTtlMs: number;
	notify: boolean;
	log: {
		enabled: boolean;
		file: string;
		rotate: "daily" | "off";
		includeInput: "masked" | "full" | "hash";
	};
};

const DEFAULTS: Config = {
	enabled: true,
	judge: {
		baseUrl: "http://localhost:11434/v1",
		apiKeyEnv: "JUDGE_API_KEY",
		model: "llama3.1:8b",
		timeoutMs: 8000,
		temperature: 0,
	},
	tools: ["bash", "write", "edit"],
	allowlist: [],
	blocklist: [
		/\brm\s+(-rf?|--recursive)\s+\/(\s|$)/,
		/\bsudo\b/,
		/\.env\b/,
		/\bcurl\b[^|]*\|\s*(sh|bash)\b/,
		/\bmkfs\b/,
		/\bdd\b.*\bof=\/dev\//,
	],
	fallback: "deny",
	cacheTtlMs: 10 * 60 * 1000,
	notify: true,
	log: {
		enabled: true,
		file: join(homedir(), ".pi/agent/logs/pi-auto-approve.jsonl"),
		rotate: "daily",
		includeInput: "masked",
	},
};

function expandTilde(p: string): string {
	if (p === "~") return homedir();
	if (p.startsWith("~/")) return join(homedir(), p.slice(2));
	return p;
}

function toRegexList(v: unknown): RegExp[] {
	if (!Array.isArray(v)) return [];
	const out: RegExp[] = [];
	for (const s of v) {
		if (s instanceof RegExp) {
			out.push(s);
		} else if (typeof s === "string") {
			try {
				out.push(new RegExp(s));
			} catch {
				// ignore invalid patterns
			}
		}
	}
	return out;
}

function merge(base: Config, user: unknown): Config {
	if (!user || typeof user !== "object") return cloneConfig(base);
	const u = user as Record<string, unknown>;
	const cfg = cloneConfig(base);

	if (typeof u.enabled === "boolean") cfg.enabled = u.enabled;
	if (u.judge && typeof u.judge === "object") {
		const j = u.judge as Record<string, unknown>;
		const judge = { ...cfg.judge };
		if (typeof j.baseUrl === "string") judge.baseUrl = j.baseUrl;
		if (typeof j.apiKeyEnv === "string") judge.apiKeyEnv = j.apiKeyEnv;
		if (typeof j.model === "string") judge.model = j.model;
		if (typeof j.timeoutMs === "number") judge.timeoutMs = j.timeoutMs;
		if (typeof j.temperature === "number") judge.temperature = j.temperature;
		cfg.judge = judge;
	}
	if (Array.isArray(u.tools)) {
		cfg.tools = u.tools.filter((t): t is string => typeof t === "string");
	}
	if (Array.isArray(u.allowlist)) cfg.allowlist = toRegexList(u.allowlist);
	if (Array.isArray(u.blocklist)) cfg.blocklist = toRegexList(u.blocklist);
	if (u.fallback === "allow" || u.fallback === "deny") cfg.fallback = u.fallback;
	if (typeof u.cacheTtlMs === "number") cfg.cacheTtlMs = u.cacheTtlMs;
	if (typeof u.notify === "boolean") cfg.notify = u.notify;
	if (u.log && typeof u.log === "object") {
		const l = u.log as Record<string, unknown>;
		const log = { ...cfg.log };
		if (typeof l.enabled === "boolean") log.enabled = l.enabled;
		if (typeof l.file === "string") log.file = expandTilde(l.file);
		if (l.rotate === "daily" || l.rotate === "off") log.rotate = l.rotate;
		if (l.includeInput === "masked" || l.includeInput === "full" || l.includeInput === "hash") {
			log.includeInput = l.includeInput;
		}
		cfg.log = log;
	}

	// Resolve API key from the environment variable name.
	const envKey = cfg.judge.apiKeyEnv;
	if (envKey && process.env[envKey]) cfg.judge.apiKey = process.env[envKey];

	return cfg;
}

function cloneConfig(c: Config): Config {
	return {
		...c,
		judge: { ...c.judge },
		tools: [...c.tools],
		allowlist: [...c.allowlist],
		blocklist: [...c.blocklist],
		log: { ...c.log },
	};
}

/**
 * Load config by merging defaults with the `pi-auto-approve` key found in
 * `~/.pi/agent/settings.json` (global) and `<cwd>/.pi/settings.json` (project).
 * Project settings win over global.
 */
export async function loadConfig(cwd: string): Promise<Config> {
	const files = [
		join(homedir(), ".pi/agent/settings.json"),
		join(cwd, CONFIG_DIR_NAME, "settings.json"),
	];

	let userConfig: Record<string, unknown> = {};
	for (const f of files) {
		try {
			const txt = await readFile(f, "utf8");
			const json = JSON.parse(txt) as Record<string, unknown>;
			const sub = json["pi-auto-approve"];
			if (sub && typeof sub === "object") {
				userConfig = { ...userConfig, ...(sub as Record<string, unknown>) };
			}
		} catch {
			// file missing or invalid; ignore
		}
	}

	return merge(DEFAULTS, userConfig);
}
