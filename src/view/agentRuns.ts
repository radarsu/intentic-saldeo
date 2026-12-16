import { sandboxScopeGuard, sandboxShallowRef } from "@intentic/extension-api";
import { refreshBadge } from "../badge.ts";
import type { AgentRun, Session } from "../core/contract.ts";
import { markTitle, resolveTitle, unmarkedItems, unresolvedItems } from "../core/runs.ts";
import { type AgentRunResponse, ROUTES } from "../core/wire.ts";
import { host } from "../host.ts";
import { type AgentLaunchCard, launchAgent } from "./launchAgent.ts";
import { call, post } from "./useSaldeo.ts";

// The session's two agent starts, "Ask the agent" and "Mark as paid in SaldeoSMART", held by the module rather than the
// session pane. A start is a POST the backend answers once the sandbox has the turn, and the owner may leave the session
// before then. When the start was the pane's mutation, its busy state went with the pane: back on the session the button
// was armed again and a second press started a second agent (a second marking run clicking the same invoices paid), and
// a refusal was said to a pane that was gone. Here, per sandbox and for whichever pane is mounted, a start stays busy
// while it is in flight, a second press runs nothing, and a refusal stays at its session until it is dismissed or that
// start is pressed again. The backend is what keeps two windows, or a press after the answer, from starting a second
// run (core/runs.ts); the launch card opens the agents board at the press, so nothing opens the board after an await.

type Kind = AgentRun["kind"];

const starting = sandboxShallowRef<ReadonlySet<string>>(() => new Set());
const failures = sandboxShallowRef<ReadonlyMap<string, string>>(() => new Map());

const keyOf = (account: string, sessionId: string, kind: Kind): string => JSON.stringify([account, sessionId, kind]);

// Whether this window has `kind`'s start in flight on the session. Reactive.
export const isStarting = (account: string, sessionId: string, kind: Kind): boolean => starting.value.has(keyOf(account, sessionId, kind));

// Why the last start of `kind` on the session was refused, until dismissed or pressed again. Reactive.
export const startFailure = (account: string, sessionId: string, kind: Kind): string | undefined => failures.value.get(keyOf(account, sessionId, kind));

const setFailure = (key: string, failure: string | undefined): void => {
    const next = new Map(failures.value);
    if (failure === undefined) {
        next.delete(key);
    } else {
        next.set(key, failure);
    }
    failures.value = next;
};

const setStarting = (key: string, on: boolean): void => {
    const next = new Set(starting.value);
    if (on) {
        next.add(key);
    } else {
        next.delete(key);
    }
    starting.value = next;
};

export const dismissStartFailure = (account: string, sessionId: string, kind: Kind): void => setFailure(keyOf(account, sessionId, kind), undefined);

// `busy` when this window already has that start in flight and nothing ran; otherwise how it ended.
export type StartOutcome = `started` | `refused` | `busy`;

const start = async (account: string, sessionId: string, kind: Kind, card: AgentLaunchCard, body: Readonly<Record<string, unknown>>): Promise<StartOutcome> => {
    const key = keyOf(account, sessionId, kind);
    if (starting.value.has(key)) {
        return `busy`;
    }
    const sameSandbox = sandboxScopeGuard();
    setStarting(key, true);
    setFailure(key, undefined);
    try {
        await launchAgent(host(), card, () => call<AgentRunResponse>(`${ROUTES.session(account, sessionId)}/${kind === `mark` ? `mark` : `ask-agent`}`, post(body)));
        return `started`;
    } catch (cause) {
        if (sameSandbox()) {
            setFailure(key, cause instanceof Error && cause.message !== `` ? cause.message : `the agent did not start`);
        }
        return `refused`;
    } finally {
        if (sameSandbox()) {
            setStarting(key, false);
            refreshBadge();
        }
    }
};

const picked = (pick: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, unknown>> => (pick === undefined ? {} : { pick });

/** "Ask the agent": a run that proposes matches for the session's unresolved rows. */
export const askAgent = (account: string, session: Session, pick?: Readonly<Record<string, unknown>>): Promise<StartOutcome> =>
    start(account, session.id, `resolve`, { title: resolveTitle(session, unresolvedItems(session).length), note: `Reading the unresolved rows` }, picked(pick));

/** "Mark as paid in SaldeoSMART": a browser run over the confirmed settlements not yet marked. */
export const markPaid = (account: string, session: Session, browserAccount: string, pick?: Readonly<Record<string, unknown>>): Promise<StartOutcome> =>
    start(account, session.id, `mark`, { title: markTitle(session, unmarkedItems(session).length), note: `Opening SaldeoSMART` }, { browserAccount, ...picked(pick) });
