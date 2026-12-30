import type { ReactNode } from "react";
import {
  Box,
  Button,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useTheme
} from "@mui/material";

interface PlacesDetailHeaderProps {
  title: string;
  subtitle: string;
  badges?: ReactNode;
  renameLabel: string;
  renameAriaLabel?: string;
  deleteLabel: string;
  deleteAriaLabel: string;
  onRename: (opener?: HTMLElement | null) => void;
  onDelete: (opener?: HTMLElement | null) => void;
  filter?: "all" | "attention";
  onFilterChange?: (next: "all" | "attention") => void;
  allCount?: number;
  attentionCount?: number;
  allLabel?: string;
  attentionLabel?: string;
  filterAriaLabel?: string;
}

export function PlacesDetailHeader({
  title,
  subtitle,
  badges,
  renameLabel,
  renameAriaLabel,
  deleteLabel,
  deleteAriaLabel,
  onRename,
  onDelete,
  filter,
  onFilterChange,
  allCount = 0,
  attentionCount = 0,
  allLabel,
  attentionLabel,
  filterAriaLabel
}: PlacesDetailHeaderProps) {
  const theme = useTheme();
  const activeTokens = theme.custom.status.purple;

  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, p: 2.25 }}>
      <Stack spacing={1.75}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1.5}
          sx={{ justifyContent: "space-between", alignItems: { xs: "stretch", sm: "flex-start" } }}
        >
          <Box sx={{ minWidth: 0, flexGrow: 1 }}>
            <Typography component="h2" sx={{ fontSize: 19, fontWeight: 700, overflowWrap: "anywhere" }}>
              {title}
            </Typography>
            <Stack
              useFlexGap
              direction="row"
              spacing={0.75}
              sx={{ mt: 0.5, alignItems: "center", flexWrap: "wrap" }}
            >
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                {subtitle}
              </Typography>
              {badges}
            </Stack>
          </Box>
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0, flexWrap: "wrap" }}>
            <Button
              variant="outlined"
              size="small"
              aria-label={renameAriaLabel}
              onClick={(e) => onRename(e.currentTarget)}
              sx={{ minHeight: { xs: 44, sm: 34 }, textTransform: "none", fontWeight: 600, whiteSpace: "nowrap" }}
            >
              {renameLabel}
            </Button>
            <Button
              variant="outlined"
              color="error"
              size="small"
              aria-label={deleteAriaLabel}
              onClick={(e) => onDelete(e.currentTarget)}
              sx={{ minHeight: { xs: 44, sm: 34 }, textTransform: "none", fontWeight: 600, whiteSpace: "nowrap" }}
            >
              {deleteLabel}
            </Button>
          </Stack>
        </Stack>

        {filter !== undefined && onFilterChange && (
          <ToggleButtonGroup
            exclusive
            size="small"
            value={filter}
            aria-label={filterAriaLabel}
            onChange={(_e, next: "all" | "attention" | null) => {
              if (next) onFilterChange(next);
            }}
            sx={{
              alignSelf: "flex-start",
              "& .MuiToggleButton-root": {
                minHeight: { xs: 44, sm: 32 },
                px: 1.75,
                textTransform: "none",
                fontWeight: 600,
                fontSize: 13,
                borderColor: "divider",
                color: "text.primary",
                "&.Mui-selected": {
                  bgcolor: activeTokens.bg,
                  color: activeTokens.text,
                  borderColor: activeTokens.border,
                  "&:hover": { bgcolor: activeTokens.bg }
                }
              }
            }}
          >
            <ToggleButton value="all" aria-pressed={filter === "all"}>
              {allLabel}{" "}
              <Box component="span" sx={{ ml: 0.75, fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>
                {allCount}
              </Box>
            </ToggleButton>
            <ToggleButton value="attention" aria-pressed={filter === "attention"}>
              {attentionLabel}{" "}
              <Box component="span" sx={{ ml: 0.75, fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>
                {attentionCount}
              </Box>
            </ToggleButton>
          </ToggleButtonGroup>
        )}
      </Stack>
    </Paper>
  );
}

export interface PlaceTestRow {
  key: string;
  code: string;
  name?: string;
  ownerLab?: string;
  readOnly?: boolean;
  readOnlyLabel?: ReactNode;
  typeOrFrequency: ReactNode;
  group?: ReactNode;
  alert: ReactNode;
  action: ReactNode;
  limit: ReactNode;
  unit: ReactNode;
  phoneSummaryLimit: ReactNode;
  trailingActions?: ReactNode;
}

interface PlaceTestsTableProps {
  rows: PlaceTestRow[];
  emptyText: string;
  isPhone: boolean;
  columnLabels: {
    test: string;
    owner?: string;
    typeOrFrequency: string;
    group?: string;
    alert: string;
    action: string;
    limit: string;
    unit: string;
    combinedLimit?: string;
    actions?: string;
  };
  showActionsColumn?: boolean;
  footerSlot?: ReactNode;
}

export function PlaceTestsTable({
  rows,
  emptyText,
  isPhone,
  columnLabels,
  showActionsColumn = false,
  footerSlot
}: PlaceTestsTableProps) {
  if (rows.length === 0) {
    return (
      <Box sx={{ px: 2.25, py: 2 }}>
        <Typography sx={{ fontSize: 13.5, color: "text.secondary" }}>{emptyText}</Typography>
        {footerSlot && <Box sx={{ mt: 1.5 }}>{footerSlot}</Box>}
      </Box>
    );
  }

  if (isPhone) {
    return (
      <Stack spacing={0} divider={<Box sx={{ borderTop: "1px solid", borderColor: "divider" }} />}>
        {rows.map((row) => (
          <Stack key={row.key} spacing={0.75} sx={{ px: 2.25, py: 1.5 }}>
            <Box sx={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", gap: 1 }}>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{columnLabels.test}</Typography>
              <Typography sx={{ fontSize: 13.5, fontWeight: 700, overflowWrap: "anywhere" }}>
                {row.code}
                {row.name && row.name !== row.code ? (
                  <Box component="span" sx={{ display: "block", fontSize: 12, fontWeight: 400, color: "text.secondary" }}>
                    {row.name}
                  </Box>
                ) : null}
              </Typography>
            </Box>
            {row.readOnly && row.ownerLab && (
              <Box sx={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", gap: 1, alignItems: "center" }}>
                <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
                  {columnLabels.owner}
                </Typography>
                <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                  <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{row.ownerLab}</Typography>
                  {row.readOnlyLabel}
                </Stack>
              </Box>
            )}
            <Box sx={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", gap: 1 }}>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{columnLabels.typeOrFrequency}</Typography>
              <Box sx={{ fontSize: 13.5 }}>{row.typeOrFrequency}</Box>
            </Box>
            {columnLabels.group && (
              <Box sx={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", gap: 1, alignItems: "center" }}>
                <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{columnLabels.group}</Typography>
                <Box sx={{ fontSize: 13.5 }}>{row.group}</Box>
              </Box>
            )}
            <Box sx={{ display: "grid", gridTemplateColumns: "110px minmax(0, 1fr)", gap: 1, alignItems: "center" }}>
              <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
                {columnLabels.combinedLimit ?? columnLabels.limit}
              </Typography>
              <Box sx={{ fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>{row.phoneSummaryLimit}</Box>
            </Box>
            {row.trailingActions && (
              <Stack direction="row" spacing={1} sx={{ pt: 0.5, justifyContent: "flex-end", flexWrap: "wrap" }}>
                {row.trailingActions}
              </Stack>
            )}
          </Stack>
        ))}
        {footerSlot && <Box sx={{ px: 2.25, py: 1.5 }}>{footerSlot}</Box>}
      </Stack>
    );
  }

  return (
    <Box sx={{ overflowX: "auto" }}>
      <Table size="small">
        <TableHead>
          <TableRow sx={{ bgcolor: "action.hover" }}>
            <TableCell sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>{columnLabels.test}</TableCell>
            <TableCell sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>{columnLabels.typeOrFrequency}</TableCell>
            {columnLabels.group && (
              <TableCell sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>{columnLabels.group}</TableCell>
            )}
            <TableCell sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>{columnLabels.alert}</TableCell>
            <TableCell sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>{columnLabels.action}</TableCell>
            <TableCell sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>{columnLabels.limit}</TableCell>
            <TableCell sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>{columnLabels.unit}</TableCell>
            {showActionsColumn && (
              <TableCell align="right" sx={{ fontWeight: 600, fontSize: 12.5, color: "text.secondary" }}>
                {columnLabels.actions ?? ""}
              </TableCell>
            )}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell sx={{ py: 1.25 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{row.code}</Typography>
                {(row.name && row.name !== row.code) || (row.readOnly && row.ownerLab) ? (
                  <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", flexWrap: "wrap", mt: 0.25 }}>
                    {row.readOnly && row.ownerLab ? (
                      <>
                        <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{row.ownerLab}</Typography>
                        {row.readOnlyLabel}
                      </>
                    ) : (
                      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{row.name}</Typography>
                    )}
                  </Stack>
                ) : null}
              </TableCell>
              <TableCell sx={{ fontSize: 13.5 }}>{row.typeOrFrequency}</TableCell>
              {columnLabels.group && <TableCell sx={{ fontSize: 13.5 }}>{row.group}</TableCell>}
              <TableCell sx={{ fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>{row.alert}</TableCell>
              <TableCell sx={{ fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>{row.action}</TableCell>
              <TableCell sx={{ fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>{row.limit}</TableCell>
              <TableCell sx={{ fontSize: 13.5, color: "text.secondary" }}>{row.unit}</TableCell>
              {showActionsColumn && (
                <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                  {row.trailingActions}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {footerSlot && <Box sx={{ px: 2.25, py: 1.5, borderTop: "1px solid", borderColor: "divider" }}>{footerSlot}</Box>}
    </Box>
  );
}
