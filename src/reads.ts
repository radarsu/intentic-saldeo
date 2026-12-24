import type { Loaded, SandboxQueryResult } from "@intentic/extension-api";
import { computed, type ComputedRef } from "vue";

// How the panes draw a backend read (`api.sandbox.query`) that gave up: a notice says why, and the pane's own list stays
// beside it with nothing in it. <Await> alone would put the failure in the list's place.

/** What an <Await> draws such a list from: the wait, else whatever there is, which after a failure is nothing. */
export const settled = <T>(read: Loaded<T>): Loaded<T | undefined> =>
    read.state === `waiting` || read.state === `ready` ? read : { state: `ready`, data: undefined, refreshing: false, refreshError: undefined };

/** Why there is nothing: the failure, or the daemon's refusal of this person, which the host leaves out of `error`. */
export const failureOf = <T>({ query, error }: Pick<SandboxQueryResult<T>, "query" | "error">): ComputedRef<string | undefined> =>
    computed(() => error.value ?? query.error.value?.message);
