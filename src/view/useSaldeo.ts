import type { SandboxQuerySpec } from "@intentic/extension-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed, type Ref, unref } from "vue";
import type { Allocation, DecideAsk, Mapping } from "../core/contract.ts";
import { ROUTES } from "../core/wire.ts";
import type {
    CompaniesResponse,
    ImportRequest,
    InvoicesResponse,
    LedgerResponse,
    SessionResponse,
    SessionsResponse,
    StatementsResponse,
    StatusResponse,
} from "../core/wire.ts";
import { refreshBadge } from "../badge.ts";
import { host } from "../host.ts";
import { failureOf, settled } from "../reads.ts";

// The view's reads and writes, all through the extension's own backend namespace; no `permissions.sandbox` entry is
// needed for that. Query keys start with `saldeo`, the name the manifest's `contributes.files` invalidates when the
// records directory changes, so an agent's proposal shows without a poll.

const KEY = `saldeo`;

export const post = (body: unknown, method = `POST`): RequestInit => ({ method, body: JSON.stringify(body), headers: { "content-type": `application/json` } });

export const call = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const response = await host().backend.request(path, init);
    const text = await response.text();
    let parsed: unknown;
    try {
        parsed = text === `` ? {} : JSON.parse(text);
    } catch {
        throw new Error(`the Saldeo backend answered ${response.status} with something that is not JSON`);
    }
    if (!response.ok) {
        const error = (parsed as { error?: string }).error;
        throw new Error(error ?? `the Saldeo backend answered ${response.status}`);
    }
    return parsed as T;
};

const reachable = () => computed(() => host().sandbox.reachable());

// What a pane lists, read the way the host makes its own reads: `loaded` is what the pane's <Await> draws, `error` the
// words its notice says.
const paneRead = <T>(spec: SandboxQuerySpec<T>) => {
    const read = host().sandbox.query(spec);
    const { data, isFetching, isFetched } = read.query;
    return { data, isFetching, isFetched, error: failureOf(read), loaded: computed(() => settled(read.loaded.value)) };
};

export const useStatus = (account: Ref<string>) =>
    useQuery({
        queryKey: computed(() => host().sandbox.key(KEY, `status`, account.value)),
        queryFn: () => call<StatusResponse>(ROUTES.status(account.value)),
        enabled: reachable(),
        staleTime: 60_000,
    });

export const useCompanies = (account: Ref<string>) =>
    useQuery({
        queryKey: computed(() => host().sandbox.key(KEY, `companies`, account.value)),
        queryFn: () => call<CompaniesResponse>(ROUTES.companies(account.value)),
        enabled: reachable(),
        staleTime: 5 * 60_000,
    });

export const useSessions = (account: Ref<string>) =>
    paneRead({
        queryKey: computed(() => host().sandbox.key(KEY, `sessions`, account.value)),
        queryFn: () => call<SessionsResponse>(ROUTES.sessions(account.value)),
        refetchInterval: 30_000,
    });

export const useSession = (account: Ref<string>, id: Ref<string | undefined>) =>
    paneRead({
        queryKey: computed(() => host().sandbox.key(KEY, `session`, account.value, id.value ?? ``)),
        queryFn: () => call<SessionResponse>(ROUTES.session(account.value, id.value ?? ``)),
        enabled: () => id.value !== undefined,
        refetchInterval: 30_000,
    });

export const useInvoices = (account: Ref<string>, company: Ref<string | undefined>, months: Ref<number>, open: Ref<boolean>) =>
    paneRead({
        queryKey: computed(() => host().sandbox.key(KEY, `invoices`, account.value, company.value ?? ``, String(months.value), open.value ? `open` : `all`)),
        queryFn: () => call<InvoicesResponse>(ROUTES.invoices(account.value, company.value ?? ``, months.value, open.value)),
        enabled: () => company.value !== undefined,
        staleTime: 5 * 60_000,
    });

export const useStatements = (account: Ref<string>, company: Ref<string | undefined>) =>
    paneRead({
        queryKey: computed(() => host().sandbox.key(KEY, `statements`, account.value, company.value ?? ``)),
        queryFn: () => call<StatementsResponse>(ROUTES.statements(account.value, company.value ?? ``)),
        enabled: () => company.value !== undefined,
        staleTime: 5 * 60_000,
    });

export const useLedger = (account: Ref<string>) =>
    paneRead({
        queryKey: computed(() => host().sandbox.key(KEY, `ledger`, account.value)),
        queryFn: () => call<LedgerResponse>(ROUTES.ledger(account.value)),
    });

// Every write invalidates the whole `saldeo` family for the account and pokes the badge: sessions, one session and
// the ledger all change together. The two agent starts are not here: a start outlives the pane (agentRuns.ts).
export const useSessionActions = (account: Ref<string>) => {
    const queries = useQueryClient();
    const settle = async (): Promise<void> => {
        await queries.invalidateQueries({ queryKey: host().sandbox.key(KEY) });
        refreshBadge();
    };
    const mutate = <TInput, TOutput>(run: (input: TInput) => Promise<TOutput>) =>
        useMutation({
            mutationFn: run,
            onSettled: () => void settle(),
        });
    const sessionPath = (id: string, action?: string) => `${ROUTES.session(unref(account), id)}${action === undefined ? `` : `/${action}`}`;
    return {
        importFile: mutate((input: ImportRequest) => call<SessionResponse>(ROUTES.sessions(unref(account)), post(input))),
        applyMapping: mutate((input: { id: string; mapping: Mapping; lookbackMonths?: number }) =>
            call<SessionResponse>(sessionPath(input.id, `mapping`), post({ mapping: input.mapping, ...(input.lookbackMonths === undefined ? {} : { lookbackMonths: input.lookbackMonths }) }, `PUT`)),
        ),
        rematch: mutate((id: string) => call<SessionResponse>(sessionPath(id, `rematch`), post({}))),
        decide: mutate((input: { id: string; transactionId: string; status: DecideAsk; invoices?: readonly Allocation[]; note?: string }) =>
            call<SessionResponse>(sessionPath(input.id, `decide`), post({ transactionId: input.transactionId, status: input.status, ...(input.invoices === undefined ? {} : { invoices: input.invoices }), ...(input.note === undefined ? {} : { note: input.note }) })),
        ),
        confirmAll: mutate((id: string) => call<SessionResponse>(sessionPath(id, `decide-all`), post({ verdict: `confident` }))),
        verify: mutate((id: string) => call<SessionResponse>(sessionPath(id, `verify`), post({}))),
        remove: mutate((id: string) => call<{ ok: true }>(sessionPath(id), { method: `DELETE` })),
    };
};

// A file the owner picked, as the import route wants it.
export const readFileForImport = (file: File): Promise<ImportRequest[`content`]> =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error ?? new Error(`could not read ${file.name}`));
        reader.onload = () => {
            const result = String(reader.result ?? ``);
            resolve(result.slice(result.indexOf(`,`) + 1));
        };
        reader.readAsDataURL(file);
    });
