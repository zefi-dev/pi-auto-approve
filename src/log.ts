import { appendFile, mkdir, stat } from "node:fs/promises";
import { dirname, join, basename } from "node:path";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

export type LogRecord = {
	ts: string;
	sessionId?: string;
	cwd: string;
	tool: string;
	inputHash: string;
	inputPreview: string;
	decision: "approve" | "deny" | "allowlist" | "blocklist" | "fallback";
	reason: string;
	judgeModel?: string;
	judgeLatencyMs?: number;
	cached: boolean;
};

function todayKey(): string {
	return new Date().toISOString().slice(0, 10);
}

/**
 * Append-only JSONL logger. Writes are serialized through a Promise queue to
 * stay safe under parallel tool execution. With `rotate: "daily"`, each day
 * gets its own file named `<base>-YYYY-MM-DD.jsonl`.
 */
export class JsonlLog {
	private queue: Promise<void> = Promise.resolve();
	private currentFile = "";
	private currentDateKey = "";
	private inited = false;
	private dirEnsured = false;

	constructor(
		private readonly filePath: string,
		private readonly rotate: "daily" | "off",
	) {}

	private computeFile(): string {
		if (this.rotate === "daily") {
			const dir = dirname(this.filePath);
			const base = basename(this.filePath).replace(/\.jsonl$/, "");
			return join(dir, `${base}-${todayKey()}.jsonl`);
		}
		return this.filePath;
	}

	private async ensureDir(): Promise<void> {
		if (this.dirEnsured) return;
		await mkdir(dirname(this.computeFile()), { recursive: true });
		this.dirEnsured = true;
	}

	append(record: LogRecord): void {
		this.queue = this.queue
			.then(async () => {
				if (this.rotate === "daily") {
					const today = todayKey();
					if (today !== this.currentDateKey) {
						this.currentDateKey = today;
						this.currentFile = this.computeFile();
						this.dirEnsured = false;
					}
				}
				if (!this.inited) {
					this.currentFile = this.computeFile();
					this.inited = true;
				}
				await this.ensureDir();
				await appendFile(this.currentFile, JSON.stringify(record) + "\n", "utf8");
			})
			.catch((err: unknown) => {
				// Never let logging break the agent flow.
				console.error("[pi-auto-approve] log write failed:", err);
			});
	}

	/**
	 * Read the last `n` records from the active log file.
	 * Returns [] if the file does not exist yet.
	 */
	async tail(n: number): Promise<LogRecord[]> {
		const file = this.computeFile();
		try {
			await stat(file);
		} catch {
			return [];
		}
		const lines: string[] = [];
		const rl = createInterface({
			input: createReadStream(file, { encoding: "utf8" }),
			crlfDelay: Infinity,
		});
		for await (const line of rl) lines.push(line);
		const tail = lines.slice(-Math.max(0, n));
		const records: LogRecord[] = [];
		for (const l of tail) {
			try {
				records.push(JSON.parse(l) as LogRecord);
			} catch {
				// skip malformed lines
			}
		}
		return records;
	}
}
