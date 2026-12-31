import { useCallback, useEffect, useMemo, useState } from "react";
import type { UseTableState } from "../../components/lab/table/useTableState";
import { MAX_PAGE_SIZE } from "../../services/fetchAllPages";
import { ReceiveService, type RegisterFilter, type RegisterPage } from "./services/ReceiveService";
import type { SampleRecord } from "./types/receivingTypes";

// The main Receiving area only offers these three item-based categories - Water, EM and
// After Cleaning are received from inside their own laboratory's workspace.
export const RECEIVING_CATEGORIES = ["FinishedProduct", "RawMaterial", "PackagingMaterial"] as const;
export const STATUS_GROUPS = ["Received", "InTesting", "UnderReview", "UnderApproval", "Approved"] as const;

const SEARCH_DELAY_MS = 300;

const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] ?? "" : value ?? "");

export interface ReceivingRegisterData {
  // null until the first answer for the current filters, or after a failure.
  page: RegisterPage | null;
  loading: boolean;
  failed: boolean;
  reload(): void;
  // Every matching row, fetched page by page, for "select all that match".
  loadAllMatching(): Promise<SampleRecord[]>;
}

// One page of the register from the server. A later answer to an earlier question is dropped.
export function useReceivingRegister(tableState: UseTableState): ReceivingRegisterData {
  const { filters, search, sort, pageSize } = tableState.state;
  const type = one(filters.type);
  const status = one(filters.status);
  const laboratory = Number(one(filters.laboratory)) || undefined;

  const [typed, setTyped] = useState(search);
  useEffect(() => {
    if (typed === search) return;
    const timer = setTimeout(() => setTyped(search), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, typed]);

  const query = useMemo<RegisterFilter>(() => ({
    categories: (RECEIVING_CATEGORIES as readonly string[]).includes(type) ? type : RECEIVING_CATEGORIES.join(","),
    search: typed,
    statusGroup: (STATUS_GROUPS as readonly string[]).includes(status) ? status : undefined,
    laboratoryId: laboratory,
    page: tableState.page,
    pageSize: pageSize === "all" ? MAX_PAGE_SIZE : pageSize,
    sortBy: sort?.key,
    sortDir: sort?.direction
  }), [type, typed, status, laboratory, tableState.page, pageSize, sort?.key, sort?.direction]);

  const [revision, setRevision] = useState(0);
  const [answer, setAnswer] = useState<{ query: RegisterFilter; revision: number; page: RegisterPage | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    ReceiveService.getRegister(query, controller.signal)
      .then((page) => { if (!controller.signal.aborted) setAnswer({ query, revision, page }); })
      .catch(() => { if (!controller.signal.aborted) setAnswer({ query, revision, page: null }); });
    return () => controller.abort();
  }, [query, revision]);

  const current = answer?.query === query && answer.revision === revision;
  const page = answer?.page ?? null;

  // The page asked for no longer exists (samples were voided or filtered away).
  const { setPage, page: pageNumber } = tableState;
  useEffect(() => {
    if (current && page && page.items.length === 0 && page.totalCount > 0 && pageNumber > 1) setPage(1);
  }, [current, page, pageNumber, setPage]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);

  const loadAllMatching = useCallback(async () => {
    const all: SampleRecord[] = [];
    for (let number = 1; ; number++) {
      // totalCount counts rows without their retests, so the pages, not the items, say when to stop.
      const result = await ReceiveService.getRegister({ ...query, page: number, pageSize: MAX_PAGE_SIZE });
      all.push(...result.items);
      if (result.items.length === 0 || number * MAX_PAGE_SIZE >= result.totalCount) return all;
    }
  }, [query]);

  return { page, loading: !current, failed: current && page === null, reload, loadAllMatching };
}
