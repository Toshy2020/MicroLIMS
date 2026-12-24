import { useEffect, useState } from "react";
import { buildNextSort } from "./registerDerived";
import { ALL_ROWS_OPTION, type RegisterSort, type ServerPagedConfig } from "./registerTypes";
import type { UseTableState } from "./useTableState";

export interface UseRegisterPersistenceOptions {
  rowsLength: number;
  pageSize: 25 | 50 | 100 | "all";
  defaultSort?: RegisterSort;
  tableState?: UseTableState;
  serverPaged?: ServerPagedConfig;
}

export function useRegisterPersistence({
  rowsLength,
  pageSize,
  defaultSort,
  tableState,
  serverPaged,
}: UseRegisterPersistenceOptions) {
  const [localSort, setLocalSort] = useState<RegisterSort | null>(defaultSort ?? null);
  const [localPage, setLocalPage] = useState(0);
  const [localRowsPerPage, setLocalRowsPerPage] = useState<number | "all">(pageSize);

  // Filtering or reloading changes the row set; a stale page could be past the end.
  useEffect(() => {
    if (!tableState && serverPaged?.page === undefined) {
      setLocalPage(0);
    }
  }, [rowsLength, tableState, serverPaged?.page]);

  const setSort = (next: RegisterSort | null) => {
    if (serverPaged?.onSortChange) {
      serverPaged.onSortChange(next);
      if (!tableState && serverPaged.sort === undefined) {
        setLocalSort(next);
      }
      return;
    }
    if (tableState) {
      tableState.setSort(next);
    } else {
      setLocalSort(next);
    }
  };

  const toggleSort = (currentSort: RegisterSort | null, key: string) => {
    setSort(buildNextSort(currentSort, key));
  };

  const handlePageChange = (nextZeroBasedPage: number) => {
    if (serverPaged?.onPageChange) {
      serverPaged.onPageChange(nextZeroBasedPage);
      if (serverPaged.page === undefined && !tableState) {
        setLocalPage(nextZeroBasedPage);
      }
      return;
    }
    if (tableState) {
      tableState.setPage(nextZeroBasedPage + 1);
    } else {
      setLocalPage(nextZeroBasedPage);
    }
  };

  const handleRowsPerPageChange = (nextSize: number) => {
    if (serverPaged?.onPageSizeChange) {
      serverPaged.onPageSizeChange(nextSize);
      return;
    }
    if (tableState) {
      tableState.setPageSize(nextSize === ALL_ROWS_OPTION ? "all" : (nextSize as 25 | 50 | 100));
    } else {
      setLocalRowsPerPage(nextSize === ALL_ROWS_OPTION ? "all" : nextSize);
      setLocalPage(0);
    }
  };

  return {
    localSort,
    localPage,
    localRowsPerPage,
    setSort,
    toggleSort,
    handlePageChange,
    handleRowsPerPageChange,
  };
}
