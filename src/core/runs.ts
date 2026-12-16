import type { AgentRun, Session, SessionItem } from "./contract.ts";

// WHETHER A SESSION'S AGENT IS STILL AT WORK, read off the session alone, since neither the backend nor the view hears the
// agent end. One run of a kind at a time per session: a second press of "Ask the agent" or "Mark as paid" while one is
// under way answers that run rather than starting another beside it (two marking agents in one SaldeoSMART web account
// would click the same invoices paid twice). Until 2026-12-16 the only guard was the view's busy state, which was one
// view's: a press left before the backend answered, a return, or a second window, each started a second agent.

// How long a run is believed to be still at work with nothing on the session to say it has finished: the backstop for
// an agent that ended without recording anything, after which the same press starts a fresh run. A marking run walks
// the web app one invoice at a time, so it is given longer.
export const RUN_HOLD_MS: Readonly<Record<AgentRun["kind"], number>> = {
    resolve: 60 * 60_000,
    mark: 3 * 60 * 60_000,
};

// The rows "Ask the agent" sends a run to: undecided, and neither confident nor set aside.
export const unresolvedItems = (session: Session): SessionItem[] =>
    session.items.filter((item) => item.decision === undefined && item.verdict !== "confident" && item.verdict !== "ignored");

// What the run still owes: for a resolve run, an unresolved row the agent has not proposed on yet; for a marking run, a
// settlement it took (pending under its conversation) with no outcome recorded.
const owes = (session: Session, run: AgentRun): boolean =>
    run.kind === "mark"
        ? session.items.some((item) => item.marking?.status === "pending" && item.marking.conversationId === run.conversationId)
        : unresolvedItems(session).some((item) => !item.proposals.some((proposal) => proposal.by === "agent"));

/** The session's latest run of `kind` while it is still at work, or undefined when a press may start one. */
export const runUnderWay = (session: Session, kind: AgentRun["kind"], now: number): AgentRun | undefined => {
    const run = session.agentRuns.findLast((candidate) => candidate.kind === kind);
    if (run === undefined) {
        return undefined;
    }
    const age = now - Date.parse(run.startedAt);
    return age < RUN_HOLD_MS[kind] && owes(session, run) ? run : undefined;
};

// The titles a run wears on the agents board: the backend names the turn with them, and the view's launch card stands in
// under the same words while the start is answered, so the one hands over to the other.
const TITLE_MAX = 80;
export const resolveTitle = (session: Pick<Session, "file">, unresolved: number): string =>
    `Saldeo: resolve ${unresolved} payments (${session.file.name})`.slice(0, TITLE_MAX);
export const markTitle = (session: Pick<Session, "file">, settlements: number): string => `Saldeo: mark ${settlements} paid (${session.file.name})`.slice(0, TITLE_MAX);

// The settlements "Mark as paid" sends a run to: confirmed, and not yet marked in SaldeoSMART.
export const unmarkedItems = (session: Session): SessionItem[] =>
    session.items.filter((item) => item.decision?.status === "confirmed" && item.marking?.status !== "ok");
