import { operationKey } from "@intentic/extension-api";
import { refreshBadge } from "../badge.ts";
import type { AgentRun, Session } from "../core/contract.ts";
import { markTitle, resolveTitle, unmarkedItems, unresolvedItems } from "../core/runs.ts";
import { type AgentRunResponse, ROUTES } from "../core/wire.ts";
import { host } from "../host.ts";
import { call, post } from "./useSaldeo.ts";

// The session's two agent starts, "Ask the agent" and "Mark as paid in SaldeoSMART", are runs of the window's ledger
// (`api.operations`), not the session pane's. A start is a POST the backend answers once the sandbox has the turn, and the
// owner may leave the session before then. When the start was the pane's mutation, its busy state went with the pane: back
// on the session the button was armed again and a second press started a second agent (a second marking run clicking the
// same invoices paid), and a refusal was said to a pane that was gone. As a run, keyed by session and kind, a start is busy
// on every pane, in this window and the others, a second press runs nothing, and a refusal stays at its session until it
// has been read there. The backend is what keeps a press after the answer from starting a second run (core/runs.ts); the
// launch card opens the agents board at the press and says a refusal there, so the run itself raises no receipt.

type Kind = AgentRun["kind"];

/** The start of a session's run of `kind`. */
export const START = operationKey<void>()((account: string, sessionId: string, kind: Kind) => `start/${encodeURIComponent(account)}/${encodeURIComponent(sessionId)}/${kind}`);

type Card = Parameters<ReturnType<typeof host>["chat"]["launchAgent"]>[0];

// Whether the agent started: not when it was refused, nor when that start was already in flight and nothing ran.
const start = async (account: string, sessionId: string, kind: Kind, failed: string, card: Card, body: Readonly<Record<string, unknown>>): Promise<boolean> => {
    const came = await host().operations.start(START(account, sessionId, kind), {
        what: card.title,
        failed,
        quiet: true,
        task: async () => {
            try {
                await host().chat.launchAgent(card, () => call<AgentRunResponse>(`${ROUTES.session(account, sessionId)}/${kind === `mark` ? `mark` : `ask-agent`}`, post(body)));
            } finally {
                refreshBadge();
            }
        },
    });
    return came.kind === `ran` && came.run.state === `done`;
};

const picked = (pick: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, unknown>> => (pick === undefined ? {} : { pick });

/** "Ask the agent": a run that proposes matches for the session's unresolved rows. */
export const askAgent = (account: string, session: Session, pick?: Readonly<Record<string, unknown>>): Promise<boolean> =>
    start(account, session.id, `resolve`, `The agent was not asked`, { title: resolveTitle(session, unresolvedItems(session).length), note: `Reading the unresolved rows` }, picked(pick));

/** "Mark as paid in SaldeoSMART": a browser run over the confirmed settlements not yet marked. */
export const markPaid = (account: string, session: Session, browserAccount: string, pick?: Readonly<Record<string, unknown>>): Promise<boolean> =>
    start(account, session.id, `mark`, `The marking run did not start`, { title: markTitle(session, unmarkedItems(session).length), note: `Opening SaldeoSMART` }, { browserAccount, ...picked(pick) });
