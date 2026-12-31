import { useState } from "react";
import { Alert, Box, Button, MenuItem, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from "@mui/material";
import { DirectionalIcon } from "../../../components/DirectionalIcon";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { fieldLabel } from "./fieldNames";
import { getPasteableColumns, isPasteableKey, pasteTargets } from "./pasteColumns";
import { effective, MAX_RECEIVE_ROWS, type SampleRow, type SharedValues } from "./model";

export interface PasteRequest {
  cells: string[][];
  rowId: string;
  control: string;
  targets: string[];
  skipped: string[];
}

interface Props {
  request: PasteRequest;
  rows: SampleRow[];
  shared: SharedValues;
  // The samples on the screen: no other is written over.
  visibleIds: string[];
  // The pasteable fields of this sample type.
  fields: string[];
  onCancel: () => void;
  onAccept: (lines: Array<Record<string, string>>, asNew: boolean) => void;
}

export function PasteDialog({ request, rows, shared, visibleIds, fields, onCancel, onAccept }: Props) {
  const { t } = useTranslation("receiving");
  const columns = getPasteableColumns(t);
  const [targets, setTargets] = useState(request.targets);
  const start = Math.max(0, rows.findIndex((r) => r.id === request.rowId));
  const count = request.cells.length;
  const into = pasteTargets(rows.map((r) => r.id), visibleIds, request.rowId, count, false);
  const options = fields.filter(isPasteableKey);

  const lines = request.cells.map((cells) =>
    Object.fromEntries(
      targets.flatMap((target, i) => {
        if (!isPasteableKey(target)) return [];
        const raw = (cells[i] ?? "").trim();
        return raw === "" ? [] : [[target, columns[target].normalize?.(raw) ?? raw]];
      })
    )
  );
  const bad = request.cells.flatMap((cells, rowIndex) =>
    targets.flatMap((target, i) => {
      if (!isPasteableKey(target)) return [];
      const problem = columns[target].check((cells[i] ?? "").trim());
      return problem ? [{ rowIndex, i, problem }] : [];
    })
  );
  const used = targets.filter(Boolean);
  const twice = new Set(used).size !== used.length;

  const current = (index: number, field: string) => {
    const row = rows[index];
    if (!row) return "";
    if (field === "sampledBy" || field === "sampledAt") return String(effective(row, shared)[field]);
    return String((row as unknown as Record<string, unknown>)[field] ?? "");
  };
  const replaced = lines
    .map((line, offset) => (Object.keys(line).some((field) => current(into[offset], field)) ? into[offset] + 1 : 0))
    .filter(Boolean);

  const blocked = bad.length > 0 || twice || used.length === 0;
  const fitsHere = into.every((index) => index < MAX_RECEIVE_ROWS);
  const fitsNew = rows.length + count <= MAX_RECEIVE_ROWS;

  return (
    <FloatingDialog
      open
      title={t("paste.title")}
      onClose={onCancel}
      maxWidth="md"
      actions={
        <>
          <Button onClick={onCancel}>{t("newSample.cancel")}</Button>
          <Button variant="outlined" disabled={blocked || !fitsNew} onClick={() => onAccept(lines, true)}>
            {t("newSamples.paste.asNew")}
          </Button>
          <Button variant="contained" disabled={blocked || !fitsHere} onClick={() => onAccept(lines, false)}>
            {t("newSamples.paste.paste")}
          </Button>
        </>
      }
    >
      <Typography variant="body2" sx={{ mb: 1 }}>
        {t("newSamples.paste.intro", { count, field: fieldLabel(request.control, t), number: start + 1 })}
      </Typography>
      <Box sx={{ overflowX: "auto" }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>{t("newSamples.paste.goesInto")}</TableCell>
              {targets.map((target, i) => (
                <TableCell key={i} sx={{ minWidth: 150 }}>
                  <TextField select size="small" fullWidth value={target}
                    onChange={(e) => setTargets(targets.map((x, at) => (at === i ? e.target.value : x)))}
                    slotProps={{ select: { displayEmpty: true, SelectDisplayProps: { "aria-label": t("newSamples.paste.columnTarget", { number: i + 1 }) } } }}>
                    <MenuItem value="">{t("newSamples.paste.skip")}</MenuItem>
                    {options.map((field) => (
                      <MenuItem key={field} value={field}>{fieldLabel(field, t)}</MenuItem>
                    ))}
                  </TextField>
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {request.cells.map((cells, rowIndex) => (
              <TableRow key={rowIndex}>
                <TableCell>
                  {t("newSamples.paste.sample", { number: into[rowIndex] + 1 })}
                  {into[rowIndex] >= rows.length && ` (${t("newSamples.paste.new")})`}
                </TableCell>
                {targets.map((target, i) => {
                  const problem = bad.find((b) => b.rowIndex === rowIndex && b.i === i)?.problem;
                  const old = target ? current(into[rowIndex], target) : "";
                  return (
                    <TableCell key={i} sx={{ color: target ? "text.primary" : "text.disabled" }}>
                      {old && (
                        <>
                          <Ltr>{old}</Ltr>
                          <DirectionalIcon><ArrowForwardIcon sx={{ fontSize: 14, mx: 0.5, verticalAlign: "middle" }} /></DirectionalIcon>
                        </>
                      )}
                      <Ltr>{cells[i] ?? ""}</Ltr>
                      {problem && <Typography variant="caption" sx={{ display: "block", color: "error.main" }}>{problem}</Typography>}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      {replaced.length > 0 && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>{t("newSamples.paste.replaces", { numbers: replaced.join(", ") })}</Alert>
      )}
      {twice && <Alert severity="error" sx={{ mt: 1.5 }}>{t("newSamples.paste.sameFieldTwice")}</Alert>}
      {(!fitsHere || !fitsNew) && <Alert severity="info" sx={{ mt: 1.5 }}>{t("grid.maxRows", { max: MAX_RECEIVE_ROWS })}</Alert>}
      {request.skipped.length > 0 && (
        <Typography variant="body2" sx={{ mt: 1.5, color: "text.secondary" }}>
          {t("newSamples.paste.notPasted", { fields: request.skipped.map((f) => fieldLabel(f, t)).join(", ") })}
        </Typography>
      )}
    </FloatingDialog>
  );
}
