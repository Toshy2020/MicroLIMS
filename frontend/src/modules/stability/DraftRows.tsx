import type { ReactNode } from "react";
import { Box, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import type { TextFieldProps } from "@mui/material";
import { useTranslation } from "../../i18n";

// One input of the draft. `name` says the row and the field; `label` is the visible label on a card (in a table the
// column header is the visible one).
export function Field({ name, label, value, onChange, select = false, ...props }:
  Omit<TextFieldProps, "onChange" | "name" | "value" | "label"> & {
    name: string; label?: ReactNode; value: string | number; onChange: (value: string) => void;
  }) {
  return <TextField {...props} select={select} size="small" fullWidth label={label} value={value}
    onChange={e => onChange(e.target.value)}
    slotProps={{ select: { native: true }, inputLabel: { shrink: true }, htmlInput: { "aria-label": name, step: "any" } }} />;
}

export interface DraftColumn<T> {
  key: string; header: string; width?: number;
  // `label` is given on a card, where no column header is above the input.
  render: (row: T, index: number, label: string | undefined) => ReactNode;
}

/** Draft rows as a table, and as one card per row where a table would not fit. */
export function DraftRows<T extends { key: number }>({ label, rows, rowName, columns, actions, actionsWidth, empty }: {
  label: string; rows: T[]; rowName: (index: number) => string; columns: DraftColumn<T>[];
  actions: (row: T, index: number) => ReactNode; actionsWidth: number; empty: string;
}) {
  const { t } = useTranslation("stability");
  const theme = useTheme();
  const cards = useMediaQuery(theme.breakpoints.down("md"));
  if (!rows.length) return <Typography sx={{ color: "text.secondary" }}>{empty}</Typography>;
  if (cards) return <Stack spacing={2} role="list" aria-label={label}>
    {rows.map((row, index) => <Box key={row.key} role="listitem" aria-label={rowName(index)}
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.5, minWidth: 0 }}>
      <Typography variant="subtitle2" sx={{ mb: 1.5 }}>{rowName(index)}</Typography>
      <Stack spacing={1.5}>
        {columns.map(column => <Box key={column.key} sx={{ minWidth: 0 }}>{column.render(row, index, column.header)}</Box>)}
        <Box>{actions(row, index)}</Box>
      </Stack>
    </Box>)}
  </Stack>;
  return <TableContainer>
    <Table size="small" aria-label={label} sx={{ tableLayout: "fixed", minWidth: 680 }}>
      <TableHead>
        <TableRow>
          {columns.map(column => <TableCell key={column.key} scope="col" sx={{ width: column.width, px: 0.5, whiteSpace: "normal", verticalAlign: "bottom" }}>{column.header}</TableCell>)}
          <TableCell scope="col" sx={{ width: actionsWidth, px: 0.5 }}>{t("actions")}</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((row, index) => <TableRow key={row.key}>
          {columns.map(column => <TableCell key={column.key} sx={{ verticalAlign: "top", px: 0.5 }}>{column.render(row, index, undefined)}</TableCell>)}
          <TableCell sx={{ verticalAlign: "top", whiteSpace: "nowrap", px: 0.5 }}>{actions(row, index)}</TableCell>
        </TableRow>)}
      </TableBody>
    </Table>
  </TableContainer>;
}
