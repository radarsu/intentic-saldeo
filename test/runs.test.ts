import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRun, Session, SessionItem } from "../src/core/contract.ts";
import { markTitle, RUN_HOLD_MS, resolveTitle, runUnderWay } from "../src/core/runs.ts";

/* Whether a session's agent is still at work, read off the session alone: what a second press of a start is answered by. */

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const at = (agoMs: number): string => new Date(NOW - agoMs).toISOString();

const sessionWith = (items: readonly Partial<SessionItem>[], runs: readonly AgentRun[]): Session =>
    ({
        id: "s1",
        file: { name: "wyciag.csv" },
        items: items.map((item, index) => ({ transactionId: `t${index}`, verdict: "ambiguous", proposals: [], ...item })),
        agentRuns: runs,
    }) as unknown as Session;

const confirmed = { status: "confirmed", invoices: [], at: at(0) } as const;

test("a marking run is at work while a settlement it took is still pending, and until its hold runs out", () => {
    const run: AgentRun = { conversationId: "c-mark", kind: "mark", startedAt: at(60_000) };
    const pending = sessionWith([{ decision: confirmed, marking: { status: "pending", at: at(60_000), conversationId: "c-mark" } }], [run]);
    assert.equal(runUnderWay(pending, "mark", NOW), run);
    // Its outcome recorded: done, whatever the clock says.
    const recorded = sessionWith([{ decision: confirmed, marking: { status: "failed", at: at(0), conversationId: "c-mark" } }], [run]);
    assert.equal(runUnderWay(recorded, "mark", NOW), undefined);
    // Pending under another, older run: not this one's to hold.
    const other = sessionWith([{ decision: confirmed, marking: { status: "pending", at: at(0), conversationId: "c-older" } }], [run]);
    assert.equal(runUnderWay(other, "mark", NOW), undefined);
    // An agent that ended without recording anything holds the session only so long.
    const stale = sessionWith([{ decision: confirmed, marking: { status: "pending", at: at(0), conversationId: "c-mark" } }], [{ ...run, startedAt: at(RUN_HOLD_MS.mark + 1) }]);
    assert.equal(runUnderWay(stale, "mark", NOW), undefined);
});

test("a resolve run is at work while an unresolved row has no proposal of the agent's yet", () => {
    const run: AgentRun = { conversationId: "c-resolve", kind: "resolve", startedAt: at(60_000) };
    assert.equal(runUnderWay(sessionWith([{ verdict: "unmatched" }], [run]), "resolve", NOW), run);
    const proposed = sessionWith([{ verdict: "ambiguous", proposals: [{ invoices: [], score: 80, reasons: [], by: "agent" }] }], [run]);
    assert.equal(runUnderWay(proposed, "resolve", NOW), undefined);
    assert.equal(runUnderWay(sessionWith([{ verdict: "unmatched" }], [{ ...run, startedAt: at(RUN_HOLD_MS.resolve + 1) }]), "resolve", NOW), undefined);
    // A run of the other kind is no answer to this press.
    assert.equal(runUnderWay(sessionWith([{ verdict: "unmatched" }], [run]), "mark", NOW), undefined);
});

test("the launch card and the backend title a run alike", () => {
    const session = sessionWith([], []);
    assert.equal(resolveTitle(session, 3), "Saldeo: resolve 3 payments (wyciag.csv)");
    assert.equal(markTitle(session, 2), "Saldeo: mark 2 paid (wyciag.csv)");
});
