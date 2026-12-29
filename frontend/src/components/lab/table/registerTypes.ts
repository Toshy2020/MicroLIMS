import type { MouseEvent, ReactNode, SyntheticEvent } from "react";
import type { SxProps, Theme } from "@mui/material/styles";
import type { StatusTone } from "../../../theme/statusTokens";
import type { BulkAction } from "./BulkActionBar";
import type { RowSelection } from "./useRowSelection";
import type { UseTableState } from "./useTableState";

export interface RegisterColumn<T> {
  key: keyof T | string;
  label: string;
  // English column title for the CSV export (the file is English whatever the interface language).
  exportLabel?: string;
  render?: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  sortable?: boolean;
  // Value compared when sorting; falls back to row[key].
  sortValue?: (row: T) => string | number | null | undefined;
  // What a CSV export carries for this column when it renders JSX or sorts by a raw value (see ExportColumn).
  exportValue?: (row: T) => string | number | null | undefined;
  width?: number | string;
  // Right-aligned with tabular figures.
  numeric?: boolean;
  // Keeps identifiers (asset codes, lot numbers) on one line.
  nowrap?: boolean;
}

export interface RegisterRowAction {
  label: string;
  onClick: (anchor?: HTMLElement) => void;
  disabled?: boolean;
  // Destructive actions render in the error color.
  danger?: boolean;
  // The reason this action cannot be taken now (the server's own sentence). The item stays focusable, ignores
  // selection and shows the reason as its secondary text, so the reason is never tooltip-only.
  reason?: string;
}

export interface RegisterSort {
  key: string;
  direction: "asc" | "desc";
}

export interface ServerPagedConfig {
  totalCount: number;
  page?: number;
  onPageChange?: (nextZeroBasedPage: number) => void;
  pageSize?: number;
  onPageSizeChange?: (nextSize: number) => void;
  pageSizeOptions?: number[];
  sortableColumns?: ReadonlySet<string> | readonly string[];
  onSortChange?: (next: RegisterSort | null) => void;
  sort?: RegisterSort | null;
}

export interface RegisterTableProps<T> {
  columns: RegisterColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string | number;
  // A mouse click also reports its event, so a caller can ignore clicks that landed on a control inside the row.
  onRowClick?: (row: T, event?: SyntheticEvent<HTMLElement>) => void;
  rowActions?: (row: T) => RegisterRowAction[];
  /** Accessible record name used inside the row actions button label (default: row id). */
  rowActionsLabel?: (row: T) => string;
  // The row whose actions menu is open, or null when it closes - for a caller that asks the server about the
  // row's actions only when someone looks at them.
  onRowActionsOpen?: (row: T | null) => void;
  loading?: boolean;
  empty: { title: string; description?: string; action?: ReactNode };
  // Default 25; options are 25/50/100.
  // "all" shows every row (virtualised above 100 rows on desktop; phones still page by 25).
  pageSize?: 25 | 50 | 100 | "all";
  dense?: boolean;
  // Sort applied before the user clicks a header.
  defaultSort?: RegisterSort;
  // Tints the row (and marks its first cell with a left border) so GMP warnings
  // such as low stock or overdue calibration stay visible at a glance.
  rowTone?: (row: T) => StatusTone | undefined;
  tableKey?: string;
  // With tableKey: columns no saved view or column choice may hide.
  requiredColumns?: readonly string[];
  tableState?: UseTableState;
  toolbar?: ReactNode;
  selection?: RowSelection<string | number>;
  isSelectable?: (row: T) => boolean;
  bulkActions?: BulkAction<string | number>[];
  totalMatching?: number;
  loadAllMatching?(): Promise<T[]>;
  // Expandable rows: a toggle button is added when renderExpanded is given.
  // Expanded state is owned by the caller so it survives virtual unmounting.
  renderExpanded?(row: T): ReactNode;
  expandedIds?: ReadonlySet<string | number>;
  onToggleExpand?(id: string | number): void;
  // Only these rows get an expand toggle (default: every row when renderExpanded is given).
  isExpandable?(row: T): boolean;
  // Optional accessible labels for the expand/collapse toggle button (e.g. referencing sample reference number instead of database id).
  expandLabel?(row: T): { expand: string; collapse: string };
  // Optional secondary details rendered after the core fields inside phone cards.
  renderPhoneDetails?(row: T): ReactNode;
  // Optional full phone card body replacing the default title/dl layout inside <li>.
  renderPhoneCard?(row: T, menuButton: ReactNode): ReactNode;
  // Accessible name of the table (the list on phones).
  label?: string;
  // Optional label making the horizontal scroll container keyboard-reachable (tabIndex={0}, role="region").
  scrollableRegionLabel?: string;
  // Extra row styling merged after the tone styling (selected row, state edge).
  rowSx?(row: T): SxProps<Theme> | undefined;
  // Accessible names for the selection checkboxes (default "Select row <id>" / "Select all rows on page").
  selectionLabels?: {
    row?(row: T): string;
    page?(count: number, allSelected: boolean): string;
  };
  // Ids the header checkbox toggles for the rows on the page (default: every selectable row on the page).
  pageSelectionIds?(pagedRows: T[]): Array<string | number>;
  // Label of the built-in audited CSV export action (default "Export CSV").
  exportLabel?: string;
  // A first cell on every row, before the chosen columns and never hidden (for example whose record it is
  // in a list that mixes laboratories): at the end it would sit outside the visible width.
  leadingCell?: { label: string; render(row: T): ReactNode };
  // A last cell on every row (for example a set of icon buttons), after the chosen columns and never hidden.
  // Centred unless the page asks for the alignment of the other columns.
  trailingCell?: { label: string; render(row: T): ReactNode; align?: "left" };
  // Phones only, opt-in: where "Sort by" is drawn (a filters panel). null draws it nowhere;
  // left out, it keeps its own row above the cards.
  phoneSortContainer?: HTMLElement | null;
  // Keep the selection checkboxes even when the caller has no bulk action the user may run
  // (the selection also feeds something outside the table, such as a grouped-actions panel).
  alwaysSelectable?: boolean;
  // The rows are already one page from the server: no client slicing, the pager counts the server total.
  // When sortableColumns and onSortChange are provided, header sorting delegates to the server.
  serverPaged?: ServerPagedConfig;
}

export interface RowActionsMenuState<T> {
  anchor: HTMLElement;
  row: T;
}

export type OpenRowMenuHandler<T> = (e: MouseEvent<HTMLElement>, row: T) => void;

export const PAGE_SIZES = [25, 50, 100];
export const SKELETON_ROWS = 5;
// Above this many rows on a page the table body scrolls inside a bounded
// region on desktop, so the column headers stay in view. Shorter pages keep
// the page itself as the only scroll container (no second scrollbar).
export const STICKY_HEADER_MIN_ROWS = 15;
// Above this many rendered rows the desktop table body is windowed.
export const VIRTUALISE_ABOVE_ROWS = 100;
export const ALL_ROWS_OPTION = -1;
export const DESKTOP_PAGE_SIZES = [...PAGE_SIZES, ALL_ROWS_OPTION];

export function sxList(sx: SxProps<Theme> | undefined): ReadonlyArray<boolean | object> {
  if (!sx) return [];
  return Array.isArray(sx) ? (sx as ReadonlyArray<boolean | object>) : [sx as object];
}
