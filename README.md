# intentic-saldeo

An intentic extension for SaldeoSMART that lets the agent and the owner match bank payments to open invoices, confirm the matches, and have the agent mark them paid.

```mermaid
flowchart LR
    csv["Bank statement CSV"] --> view["Saldeo rail view<br/>owner confirms"]
    view --> backend(["intentic.saldeo<br/>backend"])
    backend --> api["SaldeoSMART API<br/>reads"]
    backend --> records[".intentic/records/saldeo/<br/>sessions, ledger"]
    backend -->|"POST /agent"| agent["Agent turn<br/>saldeo MCP · saldeo CLI"]
    agent -->|"saldeo MCP, via the daemon"| backend
    agent --> web["SaldeoSMART web<br/>signed-in browser"]
```

- Two capability cards. `saldeosmart` takes a login and API token, and its scope switches decide which tools the agent gets. `saldeosmart-web` is a signed-in browser profile: the API cannot mark anything paid, so confirmed settlements go through the web app.
- Three parts share the types in `src/core/contract.ts`: the Vue rail view (`src/view/`), the backend under the extension's `/x` namespace (`src/server/server.ts`), which also hands the host the agent's tools (`src/mcp/tools.ts`, `contributes.tools` per SaldeoSMART card) for the daemon to mount into every turn granted that card, on every runtime, with the card's settings forwarded on each call (one process for the whole sandbox, not one per session; the host owns the MCP transport), and the `saldeo` CLI on the agent's PATH (`src/cli/saldeo.ts`).
- A reconciliation session starts from an imported bank CSV (`src/core/bank/`, with presets for Polish banks). `src/core/match/engine.ts` scores candidate invoices and gives reasons, and nothing is settled until the owner confirms. The backend then starts an isolated, unattended agent turn for the job `saldeo-reconcile` (`saldeo-mark` for a marking run), as whoever pressed (`api.daemon.asCaller`), so the model they picked in the run button applies. Started without a person behind it, the turn runs on the setup the owner gave that job (2026-12-14), which needs a 2.53 host.
- One run of each kind per session at a time (2026-12-16). The backend puts the run on the session, and a marking run's settlements as pending under it, before it asks the sandbox for the agent, one start per session at a time, and takes them back if the start is refused. A press of "Ask the agent" or "Mark as paid" while that kind's run is still at work answers the run (`already: true`) instead of starting a second; `src/core/runs.ts` says when a run has finished: a marking run once every settlement it took has an outcome, a resolve run once the agent has proposed on every unresolved row, and either one after a hold (1 hour, 3 for marking) if its agent ended without saying. The view's starts are runs of the window's ledger (`src/view/agentRuns.ts`, `api.operations`, which is why the manifest asks for a 2.76 host) and go through the agents board's launch card (`api.chat.launchAgent`), so leaving the session mid-start loses neither the busy state nor a refusal, and a second window shows the start as under way.
- State is JSON under `.intentic/records/saldeo/<account>/`, shared by every worktree and written atomically with a version check. Money is integer grosze.
- `src/core/saldeo/client.ts` signs each API request and sends calls one at a time to stay within SaldeoSMART's rate limit.

## Key files

- [intentic-extension.json](intentic-extension.json) — the capability cards, their fields and the env they map to.
- [src/core/service.ts](src/core/service.ts) — the operations every half calls.
- [src/core/match/engine.ts](src/core/match/engine.ts) — the deterministic matcher and its scoring.
- [src/server/server.ts](src/server/server.ts) — the backend routes and the two agent turns it starts.
- [src/core/runs.ts](src/core/runs.ts) — whether a session's agent is still at work, which a second press is answered by.
- [src/view/agentRuns.ts](src/view/agentRuns.ts) — the two agent starts, runs of the window's ledger so they outlive the session pane.
- [src/mcp/tools.ts](src/mcp/tools.ts) — the agent's tools for one card, gated by its switches.
- [src/extension.ts](src/extension.ts) — one rail tile per connected account, badged with pending decisions.

## Commands

```sh
pnpm install
pnpm verify    # build, typecheck, test
```
