import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { IntenticApi } from "@intentic/extension-api";
import { resetSandboxScope } from "@intentic/extension-api";
import type { Session } from "../src/core/contract.ts";
import { bindHost } from "../src/host.ts";

/* The session's agent starts are the module's, not the pane's: a start outlives the pane that pressed it, a second press
   while it is in flight runs nothing, and a refusal said after the owner left is still there when they come back. A
   second window is a second copy of the module, whose press reaches the backend, which answers it with the run already
   at work (server.test.ts). */

interface Pending {
    readonly path: string;
    readonly body: Record<string, unknown>;
    readonly answer: (status: number, body: unknown) => void;
}

const pending: Pending[] = [];
const cards: { title: string; note?: string }[] = [];

const api = {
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
} as unknown as IntenticApi;
bindHost(api);

const SESSION = {
    id: "s1",
    file: { name: "wyciag.csv" },
    items: [
        { transactionId: "t1", verdict: "confident", proposals: [], decision: { status: "confirmed", invoices: [], at: "2026-12-16T00:00:00.000Z" } },
        { transactionId: "t2", verdict: "unmatched", proposals: [] },
    ],
    agentRuns: [],
} as unknown as Session;

// A window: the module as a copy of its own.
let windows = 0;
const openWindow = async (): Promise<typeof import("../src/view/agentRuns.ts")> => {
    windows += 1;
    return (await import(`../src/view/agentRuns.ts?window=${windows}`)) as typeof import("../src/view/agentRuns.ts");
};
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
    resetSandboxScope();
    pending.length = 0;
    cards.length = 0;
});

test("a marking start stays busy for the pane that comes back, and a second press there runs nothing", async () => {
    const window = await openWindow();
    const pressed = window.markPaid("saldeosmart", SESSION, "saldeosmart-web");
    await flush();
    assert.equal(window.isStarting("saldeosmart", "s1", "mark"), true);
    assert.equal(await window.markPaid("saldeosmart", SESSION, "saldeosmart-web"), "busy");
    assert.equal(pending.length, 1);
    assert.equal(pending[0]?.path, "/accounts/saldeosmart/sessions/s1/mark");
    assert.deepEqual(pending[0]?.body, { browserAccount: "saldeosmart-web" });
    assert.deepEqual(cards, [{ title: "Saldeo: mark 1 paid (wyciag.csv)", note: "Opening SaldeoSMART" }]);
    // The other start on the same session is its own.
    assert.equal(window.isStarting("saldeosmart", "s1", "resolve"), false);

    pending[0]?.answer(200, { conversationId: "saldeo-mark-s1-1", items: 1 });
    assert.equal(await pressed, "started");
    assert.equal(window.isStarting("saldeosmart", "s1", "mark"), false);
});

test("a refusal said after the owner left stays at the session until it is dismissed or pressed again", async () => {
    const window = await openWindow();
    const pressed = window.askAgent("saldeosmart", SESSION, { agent: "anthropic" });
    await flush();
    assert.deepEqual(pending[0]?.body, { pick: { agent: "anthropic" } });
    pending[0]?.answer(502, { error: "the agent did not start: no model has allowance left" });
    assert.equal(await pressed, "refused");
    assert.equal(window.startFailure("saldeosmart", "s1", "resolve"), "the agent did not start: no model has allowance left");

    const again = window.askAgent("saldeosmart", SESSION);
    assert.equal(window.startFailure("saldeosmart", "s1", "resolve"), undefined);
    await flush();
    pending[1]?.answer(200, { conversationId: "saldeo-resolve-s1-1", items: 1 });
    assert.equal(await again, "started");
    window.dismissStartFailure("saldeosmart", "s1", "resolve");
});

test("a second window's press goes to the backend, which is what answers it with the run already at work", async () => {
    const first = await openWindow();
    const second = await openWindow();
    void first.markPaid("saldeosmart", SESSION, "saldeosmart-web");
    await flush();
    assert.equal(second.isStarting("saldeosmart", "s1", "mark"), false);
    void second.markPaid("saldeosmart", SESSION, "saldeosmart-web");
    await flush();
    assert.equal(pending.length, 2);
    for (const entry of pending) {
        entry.answer(200, { conversationId: "saldeo-mark-s1-1", items: 0, already: true });
    }
});

test("a sandbox switch takes a start and its refusal off the next sandbox's session", async () => {
    const window = await openWindow();
    const pressed = window.markPaid("saldeosmart", SESSION, "saldeosmart-web");
    await flush();
    resetSandboxScope();
    assert.equal(window.isStarting("saldeosmart", "s1", "mark"), false);
    pending[0]?.answer(502, { error: "refused" });
    await pressed;
    assert.equal(window.startFailure("saldeosmart", "s1", "mark"), undefined);
});
