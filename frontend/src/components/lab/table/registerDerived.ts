import {
  PAGE_SIZES,
  STICKY_HEADER_MIN_ROWS,
  VIRTUALISE_ABOVE_ROWS,
  type RegisterColumn,
  type RegisterSort,
  type ServerPagedConfig,
} from "./registerTypes";
import type { RowSelection } from "./useRowSelection";
import type { UseTableState } from "./useTableState";

export function compareValues(a: unknown, b: unknown): number {
  // Empty values sort last in ascending order.
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function selectDisplayedColumns<T>(
  columns: RegisterColumn<T>[],
  tableState?: UseTableState
): RegisterColumn<T>[] {
  if (!tableState) return columns;
  const byKey = new Map(columns.map((c) => [String(c.key), c]));
  return tableState.state.columns
    .map((key) => byKey.get(key))
    .filter((c): c is RegisterColumn<T> => Boolean(c));
}

export function sortRegisterRows<T>(
  rows: T[],
  columns: RegisterColumn<T>[],
  sort: RegisterSort | null,
  serverPaged?: ServerPagedConfig
): T[] {
  // A server-paged list holds one page only: sorting it would look like a sort of every record.
  if (!sort || serverPaged) return rows;
  const col = columns.find((c) => String(c.key) === sort.key);
  if (!col) return rows;
  const valueOf = (row: T) =>
    col.sortValue ? col.sortValue(row) : (row as Record<string, unknown>)[String(col.key)];
  const dir = sort.direction === "asc" ? 1 : -1;
  // Empties stay last in both directions, so compare them outside the sign flip.
  return [...rows].sort((x, y) => {
    const a = valueOf(x);
    const b = valueOf(y);
    const aEmpty = a === null || a === undefined || a === "";
    const bEmpty = b === null || b === undefined || b === "";
    if (aEmpty || bEmpty) return compareValues(a, b);
    return dir * compareValues(a, b);
  });
}

export function slicePagedRows<T>(
  sorted: T[],
  page: number,
  rowsPerPage: number,
  serverPaged: ServerPagedConfig | undefined,
  isAllPageSize: boolean
): T[] {
  if (serverPaged || isAllPageSize || sorted.length <= PAGE_SIZES[0]) {
    return sorted;
  }
  return sorted.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);
}

export function buildNextSort(sort: RegisterSort | null, key: string): RegisterSort | null {
  if (sort?.key === key) {
    return sort.direction === "asc" ? { key, direction: "desc" } : null;
  }
  return { key, direction: "asc" };
}

export function isRegisterColumnSortable<T>(
  col: RegisterColumn<T>,
  serverPaged: ServerPagedConfig | undefined,
  serverSortEnabled: boolean,
  serverSortableSet: ReadonlySet<string> | null
): boolean {
  return (
    Boolean(col.sortable) &&
    (!serverPaged || (serverSortEnabled && Boolean(serverSortableSet?.has(String(col.key)))))
  );
}

export function computeRegisterPagingState({
  rowsLength,
  isPhone,
  tableState,
  serverPaged,
  localSort,
  localPage,
  localRowsPerPage,
}: {
  rowsLength: number;
  isPhone: boolean;
  tableState?: UseTableState;
  serverPaged?: ServerPagedConfig;
  localSort: RegisterSort | null;
  localPage: number;
  localRowsPerPage: number | "all";
}) {
  const sort =
    serverPaged && serverPaged.sort !== undefined
      ? serverPaged.sort
      : tableState
        ? tableState.state.sort
        : localSort;
  const page =
    serverPaged?.page !== undefined
      ? serverPaged.page
      : tableState
        ? tableState.page - 1
        : localPage;
  const requestedAll = tableState
    ? tableState.state.pageSize === "all"
    : localRowsPerPage === "all";
  // Phone cards are never windowed, so "all" falls back to the first page size there.
  // A server page is never "all": the server caps a page, so it falls back to the largest page size.
  const isAllPageSize = requestedAll && !isPhone && !serverPaged;
  const requestedSize =
    serverPaged?.pageSize !== undefined
      ? serverPaged.pageSize
      : tableState
        ? tableState.state.pageSize
        : localRowsPerPage;
  const rowsPerPage =
    requestedSize === "all"
      ? isPhone
        ? PAGE_SIZES[0]
        : serverPaged
          ? PAGE_SIZES[PAGE_SIZES.length - 1]
          : Math.max(rowsLength, 1)
      : requestedSize;

  return { sort, page, isAllPageSize, rowsPerPage };
}

export function computeRegisterLayoutMetrics({
  rowsLength,
  pagedLength,
  displayedColumnCount,
  loading,
  dense,
  isBench,
  isPhone,
  tableState,
  serverPaged,
  hasRowActions,
  hasLeadingCell,
  hasTrailingCell,
  showSelection,
  expandable,
}: {
  rowsLength: number;
  pagedLength: number;
  displayedColumnCount: number;
  loading?: boolean;
  dense: boolean;
  isBench: boolean;
  isPhone: boolean;
  tableState?: UseTableState;
  serverPaged?: ServerPagedConfig;
  hasRowActions: boolean;
  hasLeadingCell: boolean;
  hasTrailingCell: boolean;
  showSelection: boolean;
  expandable: boolean;
}) {
  const showPagination =
    !loading && (serverPaged ? serverPaged.totalCount > 0 : rowsLength > PAGE_SIZES[0]);
  const paginationCount = serverPaged ? serverPaged.totalCount : rowsLength;
  const virtualised = !isPhone && !loading && pagedLength > VIRTUALISE_ABOVE_ROWS;
  const boundedBody = !isPhone && pagedLength > STICKY_HEADER_MIN_ROWS;
  const colSpan =
    displayedColumnCount +
    (hasRowActions ? 1 : 0) +
    (hasLeadingCell ? 1 : 0) +
    (hasTrailingCell ? 1 : 0) +
    (showSelection ? 1 : 0) +
    (expandable ? 1 : 0);
  const isCompact = tableState ? !isBench && tableState.state.density === "compact" : dense;
  const tableSize: "small" | "medium" = isCompact ? "small" : "medium";
  const cellPy = tableState ? (isCompact ? 0.5 : 1.5) : dense ? 0.75 : 1.5;

  return {
    showPagination,
    paginationCount,
    virtualised,
    boundedBody,
    colSpan,
    isCompact,
    tableSize,
    cellPy,
  };
}

export function computePageSelectionState(
  selectablePagedIds: Array<string | number>,
  selection: RowSelection<string | number> | undefined,
  showSelection: boolean
) {
  const selectedOnPageCount =
    showSelection && selection
      ? selectablePagedIds.filter((id) => selection.isSelected(id)).length
      : 0;
  const allPageSelected =
    selectablePagedIds.length > 0 && selectedOnPageCount === selectablePagedIds.length;
  const somePageSelected = selectedOnPageCount > 0 && !allPageSelected;
  return { allPageSelected, somePageSelected };
}

export function getSelectablePagedIds<T>(
  paged: T[],
  getRowId: (row: T) => string | number,
  isSelectable?: (row: T) => boolean,
  pageSelectionIds?: (pagedRows: T[]) => Array<string | number>
): Array<string | number> {
  if (pageSelectionIds) {
    return pageSelectionIds(paged);
  }
  return paged
    .filter((r) => (isSelectable ? isSelectable(r) : true))
    .map((r) => getRowId(r));
}
