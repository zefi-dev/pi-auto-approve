# pi-auto-approve

Auto-approve pi tool calls (`bash`, `write`, `edit`) using a **judge LLM** so you stay in flow without rubber-stamping every prompt.

Every decision is written to a JSONL log so you can audit what was approved/denied.

## How it works

```
LLM calls bash/write/edit
        │
   tool_call event  ──►  pi-auto-approve
        │
   1. blocklist  ──►  deny immediately
   2. allowlist  ──►  approve immediately
   3. cache hit  ──►  reuse last decision
   4. judge LLM  ──►  ask OpenAI-compatible /chat/completions
        │
   approve  ──►  let it through
   deny     ──►  { block: true, reason }
```

## Install (local dev)

```bash
# from this repo:
pi -e ./src/index.ts

# or symlink into the auto-discovered location for /reload support:
ln -s "$PWD" ~/.pi/agent/extensions/pi-auto-approve
```

## Configuration

Add a `pi-auto-approve` key to `~/.pi/agent/settings.json` (global) or `.pi/settings.json` (project, wins). See `examples/settings.example.json`.

```jsonc
{
  "pi-auto-approve": {
    "enabled": true,
    "judge": {
      "baseUrl": "http://localhost:11434/v1",   // any OpenAI-compatible endpoint
      "apiKeyEnv": "JUDGE_API_KEY",              // env var name holding the key
      "model": "llama3.1:8b",
      "timeoutMs": 8000,
      "temperature": 0
    },
    "tools": ["bash", "write", "edit"],
    "allowlist": ["^tool=bash\\ncommand=git status"],
    "blocklist": ["\\bsudo\\b", "\\.env\\b"],
    "fallback": "deny",                          // when judge fails/times out
    "cacheTtlMs": 600000,
    "notify": true,
    "log": {
      "enabled": true,
      "file": "~/.pi/agent/logs/pi-auto-approve.jsonl",
      "rotate": "daily",                         // "daily" | "off"
      "includeInput": "masked"                   // "masked" | "full" | "hash"
    }
  }
}
```

`allowlist`/`blocklist` entries are matched against a stable serialization of the tool input of the form:

```
tool=bash
command=git status
timeout=10000
```

Keys are sorted, values are JSON-stringified for non-strings. Secrets (API keys, bearer tokens, private keys, passwords) are masked before logging and before being sent to the judge.

## Commands

| Command | Description |
|---------|-------------|
| `/approve-status` | Show on/off state + decision counts |
| `/approve-toggle` | Temporarily enable/disable |
| `/approve-clear-cache` | Wipe the in-memory decision cache |
| `/approve-log [n]` | Show the last `n` (default 20) logged decisions |

## Log format

`~/.pi/agent/logs/pi-auto-approve-YYYY-MM-DD.jsonl`, one JSON object per line:

```json
{"ts":"2026-07-05T12:34:56.789Z","sessionId":"/home/u/.pi/sessions/abc.jsonl","cwd":"/proj","tool":"bash","inputHash":"9f3c...","inputPreview":"tool=bash\ncommand=rm -rf /tmp/old","decision":"deny","reason":"destructive recursive delete","judgeModel":"llama3.1:8b","judgeLatencyMs":412,"cached":false}
```

Quick analysis:

```bash
jq 'select(.decision=="deny")' ~/.pi/agent/logs/pi-auto-approve-*.jsonl
jq 'group_by(.tool) | map({tool:.[0].tool, count:length})' ~/.pi/agent/logs/pi-auto-approve-*.jsonl
```

## Security notes

- Extensions run with your full permissions. Only run judges you trust.
- The judge receives a *masked* preview of the input, never raw secrets.
- Blocklist always wins over the judge, so known-bad patterns can't be talked into.
- `fallback: "deny"` (default) refuses tool calls when the judge is unreachable.
- Read-only tools like `read`/`ls` are not gated by default; add them to `tools` if you want.
