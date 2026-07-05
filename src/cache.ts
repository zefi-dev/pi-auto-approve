export type CacheEntry = {
	decision: "approve" | "deny";
	reason: string;
	expiresAt: number;
};

/**
 * In-memory decision cache keyed by a hash of the tool input.
 * Survives only for the lifetime of the extension runtime (one session).
 */
export class DecisionCache {
	private map = new Map<string, CacheEntry>();
	private ttlMs: number;

	constructor(ttlMs: number) {
		this.ttlMs = ttlMs;
	}

	setTtl(ttlMs: number): void {
		this.ttlMs = ttlMs;
	}

	get(key: string): CacheEntry | undefined {
		const e = this.map.get(key);
		if (!e) return undefined;
		if (Date.now() > e.expiresAt) {
			this.map.delete(key);
			return undefined;
		}
		return e;
	}

	set(key: string, decision: "approve" | "deny", reason: string): void {
		this.map.set(key, { decision, reason, expiresAt: Date.now() + this.ttlMs });
	}

	clear(): void {
		this.map.clear();
	}

	size(): number {
		return this.map.size;
	}
}
