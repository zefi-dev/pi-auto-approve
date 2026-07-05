import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export type JudgeInput = {
	tool: string;
	inputPreview: string;
	cwd: string;
	recentPrompt?: string;
};

export function buildSystemPrompt(): string {
	return `You are a security approval bot for an autonomous coding agent (pi). Decide whether a tool call is safe to auto-approve.

Respond ONLY with a single JSON object on one line, no prose, no code fences:
{"decision":"approve","reason":"..."}  or  {"decision":"deny","reason":"..."}

Decision rules:
- "approve": read-only or clearly intended, in-scope operations. Examples: ls, cat, git status/diff/log, running tests, building, linting, writing/editing files inside the project working directory that match the user's stated task, installing dependencies listed in package files.
- "deny": destructive, irreversible, out-of-scope, or suspicious. Examples: rm -rf /, sudo, force-push to protected branches, deleting files outside the working directory, reading or modifying .env / secrets / credentials, curl|sh, network exfiltration, installing unexpected global packages, writing to system paths.
- When uncertain or when the input is too ambiguous to judge safely, deny.
- Reason must be a single short clause (max ~20 words).

Output JSON only.`;
}

export function buildUserPrompt(input: JudgeInput): string {
	return [
		`Tool: ${input.tool}`,
		`Working directory: ${input.cwd}`,
		input.recentPrompt ? `Recent user request:\n${input.recentPrompt}` : `Recent user request: (none)`,
		``,
		`Tool input:`,
		`"""`,
		input.inputPreview,
		`"""`,
		``,
		`Decide approve or deny. JSON only.`,
	].join("\n");
}

/**
 * Walk the current branch backwards to find the most recent user message
 * text. Used as light context for the judge LLM. Returns undefined if none.
 */
export function extractRecentPrompt(ctx: ExtensionContext, max = 500): string | undefined {
	const sm = ctx.sessionManager;
	if (!sm) return undefined;
	const entries = sm.getBranch();
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i];
		if (e?.type !== "message") continue;
		const msg = (e as { message?: { role?: string; content?: unknown } }).message;
		if (!msg || msg.role !== "user") continue;
		const content = msg.content;
		if (typeof content === "string") return content.slice(0, max);
		if (Array.isArray(content)) {
			const text = content
				.filter((c): c is { type: "text"; text: string } => typeof c === "object" && c !== null && (c as { type?: string }).type === "text")
				.map((c) => c.text)
				.join("\n");
			if (text) return text.slice(0, max);
		}
	}
	return undefined;
}
