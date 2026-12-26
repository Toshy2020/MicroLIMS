import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Box,
  LinearProgress,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  useMediaQuery,
  useTheme
} from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import { tableHeadSx } from "../../theme";
import type { StatusTone } from "../../theme/statusTokens";
import { LoadErrorAlert } from "../LoadErrorAlert";
import { EmptyState } from "./EmptyState";
import { useTranslation } from "../../i18n";

export type DetailCellAlign = "start" | "end" | "center";

export interface DetailColumn<T> {
  key: string;
  label: string;
  // Inline-end aligned with tabular figures.
  numeric?: boolean;
  align?: DetailCellAlign;
  width?: number | string;
  minWidth?: number | string;
  // Marks this column's body cells as <th scope="row">.
  rowHeader?: boolean;
  // Renders the column header text visually hidden (for action columns).
  hiddenLabel?: boolean;
  // Optional cell colSpan per row; return 0 to omit this cell (covered by a previous spanning cell).
  colSpan?: (row: T, index: number) => number;
  render: (row: T, index: number) => ReactNode;
}

export interface DetailFooterCell {
  key: string;
  content: ReactNode;
  colSpan?: number;
  numeric?: boolean;
  align?: DetailCellAlign;
  rowHeader?: boolean;
}

export interface DetailFooterRow {
  key: string | number;
  cells: DetailFooterCell[];
}

type AccessibleNameProps =
  | { label: string; labelledBy?: string }
  | { label?: string; labelledBy: string };

type StickyHeaderProps =
  | { stickyHeader: true; maxHeight: number | string }
  | { stickyHeader?: false; maxHeight?: never };

export type DetailTableProps<T> = AccessibleNameProps &
  StickyHeaderProps & {
    columns: DetailColumn<T>[];
    rows?: T[];
    getRowId?: (row: T, index: number) => string | number;
    // When rows are already present, loading keeps them visible ONLY for a refresh of the same query.
    // Callers changing query/grouping should clear rows (as TrendTable does).
    loading?: boolean;
    // Set false when the caller already wraps the table in an aria-live region.
    announceLoading?: boolean;
    error?: string | null;
    onRetry?: () => void;
    // When provided, renders EmptyState when empty. When omitted, keeps column headers and renders one "No records" row.
    emptyTitle?: string;
    emptyDescription?: string;
    footer?: DetailFooterRow[];
    rowTone?: (row: T) => StatusTone | undefined;
    selectedRowId?: string | number | null;
    dense?: boolean;
    // Keeps table row/th semantics while visually hiding header cell text (zero height, padding, and border).
    hideHeader?: boolean;
    // Optional sx applied to the scrolling TableContainer.
    sx?: SxProps<Theme>;
    // Optional row hover toggle (defaults to true).
    hover?: boolean;
  };

function resolveTextAlign(numeric?: boolean, align?: DetailCellAlign): DetailCellAlign {
  if (align) return align;
  return numeric ? "end" : "start";
}

function buildDetailRowSx(
  theme: Theme,
  tone: StatusTone | undefined,
  isSelected: boolean,
  rowHeight: number
) {
  const toneTokens = tone ? theme.custom.status[tone] : undefined;
  return {
    bgcolor: isSelected ? "action.selected" : toneTokens ? toneTokens.bg : undefined,
    "&:hover": isSelected
      ? { bgcolor: "action.selected" }
      : toneTokens
        ? { bgcolor: toneTokens.bg }
        : undefined,
    ...(toneTokens
      ? {
          "& > :first-child": {
            borderInlineStart: `3px solid ${toneTokens.border}`
          }
        }
      : undefined),
    "& .MuiTableCell-root": {
      height: rowHeight
    }
  };
}

const SKELETON_ROWS = [0, 1, 2];

function usePrintMedia(): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("print").matches
      : false
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("print");
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mql.matches);
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);
  return matches;
}

export function DetailTable<T>({
  label,
  labelledBy,
  columns,
  rows = [],
  getRowId,
  loading = false,
  announceLoading = true,
  error = null,
  onRetry,
  emptyTitle,
  emptyDescription,
  footer,
  rowTone,
  selectedRowId,
  dense = true,
  stickyHeader = false,
  maxHeight,
  hideHeader = false,
  sx,
  hover = true
}: DetailTableProps<T>) {
  const theme = useTheme();
  const { t } = useTranslation();
  const autoId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLTableSectionElement | null>(null);
  const [isScrollable, setIsScrollable] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(0);

  const hasRows = rows.length > 0;
  const loadingLabel = t("breadcrumb.loading");
  const isRefreshing = loading && hasRows;
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const isPrint = usePrintMedia();
  const hasColSpan = columns.some((c) => c.colSpan !== undefined);
  // Phones get one card per row, except fact tables (hideHeader), spanned tables, and print.
  const useCards = isPhone && !isPrint && !hideHeader && !hasColSpan;

  // Detect overflow so role="region" / tabIndex={0} only apply when scrolling is actually needed.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || useCards || typeof ResizeObserver === "undefined") {
      setIsScrollable(false);
      return;
    }
    const measure = () => {
      setIsScrollable(el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight);
      if (stickyHeader && headRef.current) {
        setHeaderHeight(Math.ceil(headRef.current.getBoundingClientRect().height));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // The table itself too: its content can grow while the container keeps its size.
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    if (stickyHeader && headRef.current) {
      ro.observe(headRef.current);
    }
    return () => ro.disconnect();
  }, [stickyHeader, rows.length, columns.length, hideHeader, useCards]);

  // Error with no rows already on screen: show LoadErrorAlert directly.
  if (error && !hasRows && !loading) {
    return <LoadErrorAlert message={error} onRetry={onRetry} />;
  }

  // Empty state with EmptyState only when emptyTitle is explicitly supplied.
  if (!loading && !error && !hasRows && emptyTitle !== undefined) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  const rowHeight = dense ? 36 : 44;
  const tableSize = dense ? "small" : "medium";
  const titleCol = columns.find((c) => c.rowHeader);
  const detailCols = columns.filter((c) => c !== titleCol && !c.hiddenLabel);
  const actionCols = columns.filter((c) => c !== titleCol && c.hiddenLabel);

  return (
    <Box sx={{ width: "100%", minWidth: 0, position: "relative" }}>
      {error && hasRows && (
        <LoadErrorAlert message={error} onRetry={onRetry} sx={{ mb: 1.5 }} />
      )}

      {loading && announceLoading && (
        <Box component="span" role="status" aria-live="polite" sx={visuallyHidden}>
          {loadingLabel}
        </Box>
      )}

      {isRefreshing && (
        <LinearProgress
          aria-hidden
          sx={{
            position: "absolute",
            top: 0,
            insetInlineStart: 0,
            insetInlineEnd: 0,
            zIndex: 3,
            height: 2,
            borderStartStartRadius: 4,
            borderStartEndRadius: 4,
            pointerEvents: "none"
          }}
        />
      )}

      {useCards ? (
        <Box
          sx={[
            {
              width: "100%",
              minWidth: 0,
              border: 1,
              borderColor: "divider",
              borderRadius: 1,
              bgcolor: "background.paper",
              overflow: "hidden",
              "@media print": {
                overflow: "visible"
              }
            },
            ...(Array.isArray(sx) ? sx : sx ? [sx] : [])
          ]}
        >
          {loading && !hasRows ? (
            <Box
              component="ul"
              aria-label={label}
              aria-labelledby={label ? undefined : labelledBy}
              aria-busy="true"
              sx={{ listStyle: "none", m: 0, p: 0 }}
            >
              {SKELETON_ROWS.map((idx) => (
                <Box
                  component="li"
                  key={`skeleton-card-${autoId}-${idx}`}
                  sx={{ p: 1.5, borderBottom: 1, borderColor: "divider", "&:last-of-type": { borderBottom: 0 } }}
                >
                  <Skeleton variant="text" width="60%" height={24} />
                  <Skeleton variant="text" width="90%" />
                  <Skeleton variant="text" width="80%" />
                </Box>
              ))}
            </Box>
          ) : !loading && !hasRows ? (
            <Box
              role="region"
              aria-label={label}
              aria-labelledby={label ? undefined : labelledBy}
              sx={{ p: 2, textAlign: "center", color: "text.secondary", fontSize: 14 }}
            >
              {t("components.detailTable.emptyTitle")}
            </Box>
          ) : (
            <Box
              component="ul"
              aria-label={label}
              aria-labelledby={label ? undefined : labelledBy}
              aria-busy={loading || undefined}
              sx={{ listStyle: "none", m: 0, p: 0 }}
            >
              {rows.map((row, rowIndex) => {
                const id = getRowId ? getRowId(row, rowIndex) : rowIndex;
                const tone = rowTone ? rowTone(row) : undefined;
                const toneTokens = tone ? theme.custom.status[tone] : undefined;
                const isSelected = selectedRowId !== undefined && selectedRowId !== null && id === selectedRowId;

                return (
                  <Box
                    component="li"
                    key={id}
                    aria-current={isSelected ? "true" : undefined}
                    data-tone={tone}
                    sx={{
                      p: 1.5,
                      borderBottom: 1,
                      borderColor: "divider",
                      "&:last-of-type": { borderBottom: 0 },
                      bgcolor: isSelected ? "action.selected" : toneTokens?.bg,
                      borderInlineStart: toneTokens ? `3px solid ${toneTokens.border}` : undefined
                    }}
                  >
                    {titleCol && (
                      <Box sx={{ fontWeight: 600, fontSize: 15, overflowWrap: "anywhere", mb: detailCols.length ? 0.75 : 0 }}>
                        {titleCol.render(row, rowIndex)}
                      </Box>
                    )}
                    {detailCols.length > 0 && (
                      <Box
                        component="dl"
                        sx={{
                          m: 0,
                          display: "grid",
                          gridTemplateColumns: "minmax(96px, auto) 1fr",
                          columnGap: 1.5,
                          rowGap: 0.5,
                          fontSize: 14
                        }}
                      >
                        {detailCols.map((c) => (
                          <Box key={c.key} sx={{ display: "contents" }}>
                            <Box component="dt" sx={{ color: "text.secondary", fontSize: 13 }}>
                              {c.label}
                            </Box>
                            <Box
                              component="dd"
                              sx={{
                                m: 0,
                                minWidth: 0,
                                overflowWrap: "anywhere",
                                ...(c.numeric ? { fontVariantNumeric: "tabular-nums" } : null)
                              }}
                            >
                              {c.render(row, rowIndex)}
                            </Box>
                          </Box>
                        ))}
                      </Box>
                    )}
                    {actionCols.length > 0 && (
                      <Box
                        sx={{
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "flex-end",
                          gap: 0.5,
                          mt: detailCols.length || titleCol ? 1 : 0
                        }}
                      >
                        {actionCols.map((c) => (
                          <Box key={c.key}>{c.render(row, rowIndex)}</Box>
                        ))}
                      </Box>
                    )}
                  </Box>
                );
              })}
            </Box>
          )}
          {footer && footer.length > 0 && (hasRows || !loading) && (
            <Box sx={{ borderTop: 1, borderColor: "divider", bgcolor: "background.paper" }}>
              {footer.map((fRow) => (
                <Box
                  key={fRow.key}
                  sx={{
                    p: 1.5,
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "baseline",
                    justifyContent: "space-between",
                    gap: 1,
                    borderBottom: 1,
                    borderColor: "divider",
                    "&:last-of-type": { borderBottom: 0 },
                    fontWeight: 600,
                    color: "text.primary",
                    fontSize: 14
                  }}
                >
                  {fRow.cells.map((cell) => (
                    <Box
                      key={cell.key}
                      component="span"
                      sx={{
                        fontVariantNumeric: cell.numeric ? "tabular-nums" : undefined,
                        overflowWrap: "anywhere"
                      }}
                    >
                      {cell.content}
                    </Box>
                  ))}
                </Box>
              ))}
            </Box>
          )}
        </Box>
      ) : (
      <TableContainer
        ref={containerRef}
        role={isScrollable ? "region" : undefined}
        aria-label={isScrollable ? label : undefined}
        aria-labelledby={isScrollable && !label ? labelledBy : undefined}
        tabIndex={isScrollable ? 0 : undefined}
        sx={[
          {
            width: "100%",
            minWidth: 0,
            overflowX: "auto",
            overflowY: stickyHeader ? "auto" : undefined,
            maxHeight: stickyHeader ? maxHeight : undefined,
            scrollPaddingTop: stickyHeader && headerHeight > 0 ? `${headerHeight}px` : undefined,
            border: 1,
            borderColor: "divider",
            borderRadius: 1,
            bgcolor: "background.paper",
            position: "relative",
            "&:focus-visible": {
              outline: "2px solid",
              outlineColor: "primary.main",
              outlineOffset: 2
            },
            "@media print": {
              maxHeight: "none",
              overflow: "visible"
            }
          },
          ...(Array.isArray(sx) ? sx : sx ? [sx] : [])
        ]}
      >
        <Table
          size={tableSize}
          stickyHeader={stickyHeader}
          aria-label={label}
          aria-labelledby={label ? undefined : labelledBy}
          aria-busy={loading || undefined}
        >
          <TableHead
            ref={headRef}
            sx={
              hideHeader
                ? undefined
                : [
                    tableHeadSx(theme),
                    {
                      "& th": {
                        fontWeight: 600,
                        whiteSpace: "nowrap"
                      }
                    }
                  ]
            }
          >
            <TableRow>
              {columns.map((c) => {
                const textAlign = resolveTextAlign(c.numeric, c.align);
                return (
                  <TableCell
                    key={c.key}
                    scope="col"
                    sx={
                      hideHeader
                        ? {
                            p: 0,
                            border: 0,
                            height: 0,
                            lineHeight: 0,
                            fontSize: 0,
                            overflow: "hidden"
                          }
                        : {
                            textAlign,
                            width: c.width,
                            minWidth: c.minWidth,
                            height: rowHeight
                          }
                    }
                  >
                    {c.hiddenLabel || hideHeader ? (
                      <Box component="span" sx={visuallyHidden}>
                        {c.label}
                      </Box>
                    ) : (
                      c.label
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          </TableHead>

          <TableBody>
            {loading && !hasRows ? (
              SKELETON_ROWS.map((idx) => (
                <TableRow key={`skeleton-${autoId}-${idx}`}>
                  {columns.map((c) => (
                    <TableCell key={c.key} sx={{ height: rowHeight }}>
                      <Skeleton variant="text" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : !loading && !hasRows ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  sx={{ textAlign: "center", color: "text.secondary", height: rowHeight }}
                >
                  {t("components.detailTable.emptyTitle")}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row, rowIndex) => {
                const id = getRowId ? getRowId(row, rowIndex) : rowIndex;
                const tone = rowTone ? rowTone(row) : undefined;
                const isSelected = selectedRowId !== undefined && selectedRowId !== null && id === selectedRowId;
                const rowSx = buildDetailRowSx(theme, tone, isSelected, rowHeight);

                return (
                  <TableRow
                    key={id}
                    hover={hover}
                    selected={isSelected}
                    aria-current={isSelected ? "true" : undefined}
                    data-tone={tone}
                    sx={rowSx}
                  >
                    {columns.map((c) => {
                      const span = c.colSpan ? c.colSpan(row, rowIndex) : 1;
                      if (span === 0) return null;
                      const textAlign = resolveTextAlign(c.numeric, c.align);
                      return (
                        <TableCell
                          key={c.key}
                          colSpan={span > 1 ? span : undefined}
                          component={c.rowHeader ? "th" : "td"}
                          scope={c.rowHeader ? "row" : undefined}
                          sx={{
                            textAlign,
                            fontVariantNumeric: c.numeric ? "tabular-nums" : undefined,
                            fontWeight: c.rowHeader ? 600 : undefined,
                            width: c.width,
                            minWidth: c.minWidth
                          }}
                        >
                          {c.render(row, rowIndex)}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })
            )}
          </TableBody>

          {footer && footer.length > 0 && (hasRows || !loading) && (
            <TableFooter>
              {footer.map((fRow) => (
                <TableRow key={fRow.key}>
                  {fRow.cells.map((cell) => (
                    <TableCell
                      key={cell.key}
                      colSpan={cell.colSpan}
                      component={cell.rowHeader ? "th" : "td"}
                      scope={cell.rowHeader ? "row" : undefined}
                      sx={{
                        textAlign: resolveTextAlign(cell.numeric, cell.align),
                        fontVariantNumeric: cell.numeric ? "tabular-nums" : undefined,
                        fontWeight: 600,
                        color: "text.primary",
                        borderTop: 1,
                        borderColor: "divider",
                        height: rowHeight
                      }}
                    >
                      {cell.content}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableFooter>
          )}
        </Table>
      </TableContainer>
      )}
    </Box>
  );
}
