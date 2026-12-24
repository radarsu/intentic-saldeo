import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { effectScope } from "vue";
import { type IntenticApi, resetSandboxScope } from "@intentic/extension-api";
import { type FakeSession, fakeSessionApi } from "@intentic/extension-api/session-testing";
import type { Session } from "../src/core/contract.ts";
import { bindHost, host } from "../src/host.ts";
import { askAgent, markPaid, START } from "../src/view/agentRuns.ts";

/* The session's agent starts are runs of the window's ledger, not the pane's: a start outlives the pane that pressed it, a
   second press while it is in flight runs nothing, and a refusal said after the owner left is still there when they come
   back. A press after the answer reaches the backend, which answers it with the run already at work (server.test.ts). */

interface Pending {
    readonly path: string;
    readonly body: Record<string, unknown>;
    readonly answer: (status: number, body: unknown) => void;
}

const pending: Pending[] = [];
const cards: { title: string; note?: string }[] = [];
let session: FakeSession;

const SESSION = {
    id: "s1",
    file: { name: "wyciag.csv" },
    items: [
        { transactionId: "t1", verdict: "confident", proposals: [], decision: { status: "confirmed", invoices: [], at: "2026-12-16T00:00:00.000Z" } },
        { transactionId: "t2", verdict: "unmatched", proposals: [] },
    ],
    agentRuns: [],
} as unknown as Session;

// The session's pane, as it sets up; `close` is the owner leaving it.
const openPane = (kind: "resolve" | "mark") => {
    const scope = effectScope();
    const start = scope.run(() => host().operations.use(START("saldeosmart", "s1", kind)));
    assert.ok(start);
    return { start, close: () => scope.stop() };
};
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
    resetSandboxScope();
    pending.length = 0;
    cards.length = 0;
    session = fakeSessionApi();
    bindHost({
        ...session.api,
        chat: {
            launchAgent: async (card: { title: string; note?: string }, start: () => Promise<unknown>) => {
                cards.push(card);
                return await start();
            },
        },
        backend: {
            request: (path: string, init?: RequestInit) =>
                new Promise<Response>((resolve) => {
                    pending.push({ path, body: JSON.parse(String(init?.body)) as Record<string, unknown>, answer: (status, body) => resolve(Response.json(body, { status })) });
                }),
        },
        // The badge's poll, poked after every start, reads nothing while the sandbox does not answer.
        sandbox: { reachable: () => false },
        workspace: { onDidChangeFiles: () => ({ dispose: () => undefined }) },
    } as unknown as IntenticApi);
});

test("a marking start stays busy for the pane that comes back, and a second press there runs nothing", async () => {
    const left = openPane("mark");
    const pressed = markPaid("saldeosmart", SESSION, "saldeosmart-web");
    await flush();
    left.close();

    const { start } = openPane("mark");
    assert.equal(start.busy.value, true);
    assert.equal(await markPaid("saldeosmart", SESSION, "saldeosmart-web"), false);
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.path, "/accounts/saldeosmart/sessions/s1/mark");
    assert.deepEqual(pending[0]?.body, { browserAccount: "saldeosmart-web" });
    assert.deepEqual(cards, [{ title: "Saldeo: mark 1 paid (wyciag.csv)", note: "Opening SaldeoSMART" }]);
    // The other start on the same session is its own.
    assert.equal(openPane("resolve").start.busy.value, false);

    pending[0]?.answer(200, { conversationId: "saldeo-mark-s1-1", items: 1 });
    assert.equal(await pressed, true);
    assert.equal(start.busy.value, false);
    assert.deepEqual(session.receipts, []);
});

test("a refusal said after the owner left stays at the session until it has been read there or it is pressed again", async () => {
    const left = openPane("resolve");
    const pressed = askAgent("saldeosmart", SESSION, { agent: "anthropic" });
    await flush();
    left.close();
    assert.deepEqual(pending[0]?.body, { pick: { agent: "anthropic" } });
    pending[0]?.answer(502, { error: "the agent did not start: no model has allowance left" });
    assert.equal(await pressed, false);
    // The launch card said it where the owner was; a receipt would say it twice.
    assert.deepEqual(session.receipts, []);

    const { start } = openPane("resolve");
    assert.deepEqual(start.failure.value, { title: "The agent was not asked", detail: "the agent did not start: no model has allowance left" });
    const again = askAgent("saldeosmart", SESSION);
    assert.equal(start.failure.value, undefined);
    await flush();
    pending[1]?.answer(200, { conversationId: "saldeo-resolve-s1-1", items: 1 });
    assert.equal(await again, true);
});
