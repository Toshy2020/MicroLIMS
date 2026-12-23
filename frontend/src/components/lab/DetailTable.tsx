import { useId, useState } from "react";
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
  Tooltip,
  useTheme
} from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import { tableHeadSx } from "../../theme";
import type { StatusTone } from "../../theme/statusTokens";
import { LoadErrorAlert } from "../LoadErrorAlert";
import { EmptyState } from "./EmptyState";
import { useTranslation } from "../../i18n";

export interface DetailColumn<T> {
  key: string;
  label: string;
  // Right-aligned (inline-end) with tabular figures.
  numeric?: boolean;
  align?: "left" | "right" | "center" | "start" | "end";
  width?: number | string;
  minWidth?: number | string;
  // Marks this column's body cells as <th scope="row">.
  rowHeader?: boolean;
  // Truncates visually while keeping full text available to keyboard, touch, and screen readers.
  // Never set on a result, limit, signature, reason, or identifier.
  truncate?: boolean;
  // Renders the column header text visually hidden (for action columns).
  hiddenLabel?: boolean;
  render: (row: T, index: number) => ReactNode;
}

export interface DetailFooterCell {
  key: string;
  content: ReactNode;
  colSpan?: number;
  numeric?: boolean;
  align?: "left" | "right" | "center" | "start" | "end";
  rowHeader?: boolean;
}

export interface DetailFooterRow {
  key: string | number;
  cells: DetailFooterCell[];
}

export interface DetailSpanRow {
  content: ReactNode;
  // Number of leading columns rendered normally before the spanning cell (defaults to 0).
  leadColumns?: number;
}

type AccessibleNameProps =
  | { label: string; labelledBy?: string }
  | { label?: string; labelledBy: string };

export type DetailTableProps<T> = AccessibleNameProps & {
  columns: DetailColumn<T>[];
  rows?: T[];
  getRowId?: (row: T, index: number) => string | number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  footer?: DetailFooterRow[];
  rowTone?: (row: T) => StatusTone | undefined;
  selectedRowId?: string | number | null;
  dense?: boolean;
  stickyHeader?: boolean;
  maxHeight?: number | string;
  // Keeps <th scope="col"> present for assistive tech while visually hiding the header band.
  hideHeader?: boolean;
  // Optional override to render a row with a cell spanning remaining columns (e.g. text instructions).
  spanRow?: (row: T, index: number) => DetailSpanRow | null;
  // Optional custom class or sx applied to the scrolling TableContainer.
  sx?: SxProps<Theme>;
  // Optional custom row hover toggle (defaults to true).
  hover?: boolean;
  // Optional custom borderless paper styling toggle (defaults to true bordered).
  bordered?: boolean;
};

function resolveTextAlign(
  numeric?: boolean,
  align?: "left" | "right" | "center" | "start" | "end"
): "start" | "end" | "center" {
  if (align === "center") return "center";
  if (align === "right" || align === "end") return "end";
  if (align === "left" || align === "start") return "start";
  return numeric ? "end" : "start";
}

function TruncatedCellText({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  // Extract string title when children is plain text/number so keyboard, touch, and hover can reveal it.
  const fullText = typeof children === "string" || typeof children === "number" ? String(children) : undefined;
  if (!fullText) return <>{children}</>;

  return (
    <Tooltip
      title={fullText}
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      arrow
      disableInteractive={false}
    >
      <Box
        component="span"
        tabIndex={0}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((prev) => !prev);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        onBlur={() => setOpen(false)}
        sx={{
          display: "inline-block",
          maxWidth: "100%",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          verticalAlign: "bottom",
          borderRadius: 0.5,
          "&:focus-visible": {
            outline: "2px solid",
            outlineColor: "primary.main",
            outlineOffset: 1
          }
        }}
      >
        {children}
      </Box>
    </Tooltip>
  );
}

const SKELETON_ROWS = [0, 1, 2];

function buildDetailRowSx(
  theme: Theme,
  tone: StatusTone | undefined,
  isSelected: boolean,
  cellMinHeight: number,
  isBench: boolean
) {
  const toneTokens = tone ? theme.custom.status[tone] : undefined;
  return {
    bgcolor: isSelected ? "action.selected" : toneTokens ? toneTokens.bg : undefined,
    ...(toneTokens
      ? {
          "& > :first-of-type": {
            borderInlineStart: `3px solid ${toneTokens.border}`
          }
        }
      : undefined),
    "& .MuiTableCell-root": {
      minHeight: cellMinHeight,
      ...(isBench ? { py: 1.5 } : undefined)
    },
    "& .MuiButtonBase-root": isBench ? { minHeight: 48, minWidth: 48 } : undefined
  };
}

export function DetailTable<T>({
  label,
  labelledBy,
  columns,
  rows = [],
  getRowId,
  loading = false,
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
  spanRow,
  sx,
  hover = true,
  bordered = true
}: DetailTableProps<T>) {
  const theme = useTheme();
  const { t } = useTranslation();
  const autoId = useId();
  const isBench = Boolean(theme.custom?.bench);
  const hasRows = rows.length > 0;
  const effectiveLabel = label;
  const effectiveLabelledBy = labelledBy;
  const loadingLabel = t("breadcrumb.loading");

  // Error with no rows already on screen: show LoadErrorAlert directly.
  if (error && !hasRows && !loading) {
    return <LoadErrorAlert message={error} onRetry={onRetry} />;
  }

  // Empty state when not loading and no error.
  if (!loading && !error && !hasRows) {
    return (
      <EmptyState
        title={emptyTitle ?? t("components.detailTable.emptyTitle")}
        description={emptyDescription}
      />
    );
  }

  // In bench mode keep 48px touch targets; otherwise follow dense vs standard.
  const cellMinHeight = isBench ? 48 : dense ? 36 : 44;
  const tableSize = !isBench && dense ? "small" : "medium";
  const stickyScrollPadding = stickyHeader ? (isBench ? 56 : 44) : undefined;
  const refreshingRows = loading && hasRows;

  return (
    <Box sx={{ width: "100%" }}>
      {error && hasRows && (
        <LoadErrorAlert message={error} onRetry={onRetry} sx={{ mb: 1.5 }} />
      )}

      {loading && (
        <Box component="span" role="status" aria-live="polite" sx={visuallyHidden}>
          {loadingLabel}
        </Box>
      )}

      <TableContainer
        role="region"
        aria-label={effectiveLabel}
        aria-labelledby={effectiveLabel ? undefined : effectiveLabelledBy}
        tabIndex={0}
        sx={[
          {
            width: "100%",
            overflowX: "auto",
            overflowY: stickyHeader && maxHeight !== undefined ? "auto" : undefined,
            maxHeight: stickyHeader ? maxHeight : undefined,
            scrollPaddingTop: stickyScrollPadding ? `${stickyScrollPadding}px` : undefined,
            border: bordered ? 1 : 0,
            borderColor: "divider",
            borderRadius: bordered ? 1 : 0,
            bgcolor: "background.paper",
            position: "relative",
            "&:focus-visible": {
              outline: "2px solid",
              outlineColor: "primary.main",
              outlineOffset: 2
            }
          },
          ...(Array.isArray(sx) ? sx : sx ? [sx] : [])
        ]}
      >
        {refreshingRows && (
          <LinearProgress
            aria-hidden
            sx={{ position: "sticky", top: 0, insetInlineStart: 0, insetInlineEnd: 0, zIndex: 3, height: 2 }}
          />
        )}

        <Table
          size={tableSize}
          stickyHeader={stickyHeader}
          aria-label={effectiveLabel}
          aria-labelledby={effectiveLabel ? undefined : effectiveLabelledBy}
          aria-busy={loading || undefined}
          sx={{
            tableLayout: columns.some((c) => c.truncate) ? "fixed" : undefined,
            opacity: refreshingRows ? 0.72 : 1,
            transition: "opacity 120ms ease"
          }}
        >
          <TableHead
            sx={
              hideHeader
                ? visuallyHidden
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
                    sx={{
                      textAlign,
                      width: c.width,
                      minWidth: c.minWidth,
                      minHeight: cellMinHeight
                    }}
                  >
                    {c.hiddenLabel ? (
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
            {loading && !hasRows
              ? SKELETON_ROWS.map((idx) => (
                  <TableRow key={`skeleton-${autoId}-${idx}`}>
                    {columns.map((c) => (
                      <TableCell key={c.key} sx={{ minHeight: cellMinHeight }}>
                        <Skeleton variant="text" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : rows.map((row, rowIndex) => {
                  const id = getRowId ? getRowId(row, rowIndex) : rowIndex;
                  const tone = rowTone ? rowTone(row) : undefined;
                  const isSelected = selectedRowId !== undefined && selectedRowId !== null && id === selectedRowId;
                  const span = spanRow ? spanRow(row, rowIndex) : null;
                  const rowSx = buildDetailRowSx(theme, tone, isSelected, cellMinHeight, isBench);

                  if (span) {
                    const leadCount = Math.min(Math.max(span.leadColumns ?? 0, 0), columns.length);
                    const spanCount = columns.length - leadCount;
                    return (
                      <TableRow
                        key={id}
                        hover={hover}
                        selected={isSelected}
                        aria-selected={selectedRowId !== undefined ? isSelected : undefined}
                        data-tone={tone}
                        sx={rowSx}
                      >
                        {columns.slice(0, leadCount).map((c) => {
                          const textAlign = resolveTextAlign(c.numeric, c.align);
                          return (
                            <TableCell
                              key={c.key}
                              component={c.rowHeader ? "th" : "td"}
                              scope={c.rowHeader ? "row" : undefined}
                              sx={{
                                textAlign,
                                fontVariantNumeric: c.numeric ? "tabular-nums" : undefined,
                                fontWeight: c.rowHeader ? 600 : undefined,
                                maxWidth: c.truncate ? 0 : undefined
                              }}
                            >
                              {c.truncate ? <TruncatedCellText>{c.render(row, rowIndex)}</TruncatedCellText> : c.render(row, rowIndex)}
                            </TableCell>
                          );
                        })}
                        {spanCount > 0 && (
                          <TableCell colSpan={spanCount} sx={{ textAlign: "start" }}>
                            {span.content}
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  }

                  return (
                    <TableRow
                      key={id}
                      hover={hover}
                      selected={isSelected}
                      aria-selected={selectedRowId !== undefined ? isSelected : undefined}
                      data-tone={tone}
                      sx={rowSx}
                    >
                      {columns.map((c) => {
                        const textAlign = resolveTextAlign(c.numeric, c.align);
                        const content = c.render(row, rowIndex);
                        return (
                          <TableCell
                            key={c.key}
                            component={c.rowHeader ? "th" : "td"}
                            scope={c.rowHeader ? "row" : undefined}
                            sx={{
                              textAlign,
                              fontVariantNumeric: c.numeric ? "tabular-nums" : undefined,
                              fontWeight: c.rowHeader ? 600 : undefined,
                              width: c.width,
                              minWidth: c.minWidth,
                              maxWidth: c.truncate ? 0 : undefined,
                              overflow: c.truncate ? "hidden" : undefined
                            }}
                          >
                            {c.truncate ? <TruncatedCellText>{content}</TruncatedCellText> : content}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                })}
          </TableBody>

          {footer && footer.length > 0 && !loading && (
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
                        borderColor: "divider"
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
    </Box>
  );
}
