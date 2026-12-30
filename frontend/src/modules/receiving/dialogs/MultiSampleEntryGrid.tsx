import { useEffect, useMemo, useRef, useState } from "react";
import type { ClipboardEvent } from "react";
import {
  Box,
  Typography,
  Table,
  TableHead,
  TableRow,
  TableCell,
  TableBody,
  Select,
  MenuItem,
  TextField,
  Autocomplete,
  IconButton,
  Button,
  Paper,
  Tooltip,
  Checkbox,
  FormControlLabel,
  FormGroup,
  CircularProgress,
  useTheme
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import AddIcon from "@mui/icons-material/Add";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import {
  BatchReceivedSample,
  ReceiveRowItem,
  ReceivingMasterData,
  SampleCategoryKey,
  ReceiptLabOption
} from "../types/receivingTypes";
import { ReceiveService } from "../services/ReceiveService";
import { tableHeadSx } from "../../../theme";
import { DateField } from "../../../components/DateField";
import { LastChoiceField } from "../../../components/entry/LastChoiceField";
import { useGridNavigation } from "../../../components/entry/useGridNavigation";
import { parseClipboardTable } from "../../../components/entry/parseClipboardTable";
import { PastePreviewDialog } from "../../../components/entry/PastePreviewDialog";
import type { PasteAcceptedRow, PasteColumn, PastePlan } from "../../../components/entry/PastePreviewDialog";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { CustomerPicker } from "../../../components/CustomerPicker";
import { useRows } from "../../../hooks/useRows";
import { publicApiService } from "../../../services/publicApiService";
import { getChoiceColumnLabels, getPasteableColumns, isPasteableKey } from "./receivingPaste";
import { CLEANING_TECHNIQUES } from "../../laboratoryConfiguration/afterCleaning/cleaningTechniques";

// Unit symbols for the retained quantity (SI symbols, not translated).
const RETAINED_QUANTITY_UNITS = ["g", "mg", "kg", "mL", "L"] as const;

export const MAX_RECEIVE_ROWS = 100;

// The two laboratories always shown in the Laboratories column, even when
// the item has no tests for one of them - so the receiver sees a disabled
// "(0)" entry rather than a lab silently missing. Mirrors env.md's fixed
// section codes (Code is never renamed).
const ALL_LAB_CODES: Array<"MICRO" | "FP"> = ["MICRO", "FP"];

export type LabMode = { kind: "choose" } | { kind: "fixed"; sectionId: number; code?: string };

export interface FocusErrorTarget {
  row: number;
  field: string;
  nonce: number;
}

interface GridColumnDef {
  key: string;
  isEditable?: (row: ReceiveRowItem) => boolean;
  copyDown?: (above: ReceiveRowItem, rowIndex: number) => void;
}

const cellErrorId = (rowIdx: number, field: string) => `receive-cell-err-${rowIdx}-${field}`;

function CellError({ rowIdx, field, message }: { rowIdx: number; field: string; message?: string }) {
  const theme = useTheme();
  if (!message) return null;
  return (
    <Typography
      id={cellErrorId(rowIdx, field)}
      sx={{ fontSize: 11, color: theme.custom.status.detected.text, mt: 0.25 }}
    >
      {message}
    </Typography>
  );
}

interface Props {
  showCustomer?: boolean;
  category: SampleCategoryKey;
  rows: ReceiveRowItem[];
  masterData: ReceivingMasterData;
  labMode: LabMode;
  onChangeRow: <K extends keyof ReceiveRowItem>(index: number, field: K, value: ReceiveRowItem[K]) => void;
  onAddRow: () => void;
  onDeleteRow: (index: number) => void;
  onSave?: () => void;
  focusErrorTarget?: FocusErrorTarget | null;
  coaErrorByRow?: Record<number, string>;
  retryingCoaRow?: number | null;
  onRetryCoa?: (rowIndex: number) => void;
  receivedByRow?: Record<number, BatchReceivedSample>;
  firstRowDefaults?: {
    causeOfTestingId?: boolean;
    sampledBy?: boolean;
  };
}

export function MultiSampleEntryGrid({
  category,
  rows,
  masterData,
  labMode,
  onChangeRow,
  onAddRow,
  onDeleteRow,
  onSave,
  focusErrorTarget,
  coaErrorByRow,
  retryingCoaRow,
  onRetryCoa,
  receivedByRow,
  firstRowDefaults,
  showCustomer
}: Props) {
  const theme = useTheme();
  const { t } = useTranslation(["receiving", "publicApi"]);
  const isItemBased = category === "product" || category === "rm" || category === "pm";
  const customerColumn = showCustomer && isItemBased;
  const customers = useRows(publicApiService.activeCustomers, 0, customerColumn && !receivedByRow);
  const isWater = category === "water";
  const isEM = category === "em";
  const isAC = category === "ac";
  const isPhyschem = labMode.kind === "fixed" && labMode.code !== "MICRO";
  const showLabColumn = isItemBased && labMode.kind === "choose";

  // Cached receipt-labs by item id, shared across rows that picked the
  // same item - avoids one fetch per row for a repeated item.
  const [labOptionsByItem, setLabOptionsByItem] = useState<Record<string, ReceiptLabOption[]>>({});
  const [loadingItemIds, setLoadingItemIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!showLabColumn) return;
    const itemIds = Array.from(new Set(rows.map((r) => r.itemId).filter((id): id is number => Boolean(id))));
    itemIds.forEach((id) => {
      const key = String(id);
      if (labOptionsByItem[key] || loadingItemIds.has(key)) return;
      setLoadingItemIds((prev) => new Set(prev).add(key));
      ReceiveService.receiptLabs(id)
        .then((labs) => setLabOptionsByItem((prev) => ({ ...prev, [key]: labs })))
        .finally(() => setLoadingItemIds((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, showLabColumn]);

  // Default every row to all labs the item has tests for, once its
  // receipt-labs have loaded - only when the row hasn't been touched yet.
  useEffect(() => {
    if (!showLabColumn) return;
    rows.forEach((row, idx) => {
      if (!row.itemId || row.targetSectionIds !== undefined) return;
      const options = labOptionsByItem[String(row.itemId)];
      if (!options) return;
      onChangeRow(idx, "targetSectionIds", options.filter((o) => o.testCount > 0).map((o) => o.sectionId));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, labOptionsByItem, showLabColumn]);

  // Grades per item (raw materials with graded specifications). Loaded once
  // per item, then copied onto each row so the dialog can require a grade.
  const [gradesByItem, setGradesByItem] = useState<Record<string, string[]>>({});
  const requestedGradeItems = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isItemBased) return;
    rows.forEach((row) => {
      if (!row.itemId) return;
      const key = String(row.itemId);
      if (gradesByItem[key] || requestedGradeItems.current.has(key)) return;
      requestedGradeItems.current.add(key);
      ReceiveService.itemGrades(Number(row.itemId))
        .then((grades) => setGradesByItem((prev) => ({ ...prev, [key]: grades })))
        .catch(() => requestedGradeItems.current.delete(key));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, isItemBased]);

  useEffect(() => {
    if (!isItemBased) return;
    rows.forEach((row, idx) => {
      if (!row.itemId || row.gradeOptions !== undefined) return;
      const grades = gradesByItem[String(row.itemId)];
      if (grades) {
        onChangeRow(idx, "gradeOptions", grades);
        // One grade only: preselect it (still shown and changeable).
        if (grades.length === 1 && !row.grade) onChangeRow(idx, "grade", grades[0]);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, gradesByItem, isItemBased]);

  // Raw materials only: the supplier's CoA can be attached while receiving.
  const showCoaColumn = category === "rm";
  const showGradeColumn = isItemBased && rows.some((r) => r.gradeOptions && r.gradeOptions.length > 0);

  const columns = useMemo<GridColumnDef[]>(() => {
    const cols: GridColumnDef[] = [];
    if (isItemBased) {
      cols.push({
        key: "itemId",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "itemId", above.itemId ?? "");
          onChangeRow(rowIndex, "targetSectionIds", above.targetSectionIds ? [...above.targetSectionIds] : undefined);
          onChangeRow(rowIndex, "gradeOptions", above.gradeOptions ? [...above.gradeOptions] : undefined);
          onChangeRow(rowIndex, "grade", above.grade ?? "");
        }
      });
    }
    if (showLabColumn) {
      cols.push({
        key: "targetSectionIds",
        isEditable: (row) => Boolean(row.itemId),
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "targetSectionIds", above.targetSectionIds ? [...above.targetSectionIds] : []);
        }
      });
    }
    if (showGradeColumn) {
      cols.push({
        key: "grade",
        isEditable: (row) => Boolean(row.gradeOptions && row.gradeOptions.length > 0),
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "grade", above.grade ?? "");
        }
      });
    }
    if (showCoaColumn) {
      cols.push({ key: "coaFile" });
    }
    if (isAC) {
      cols.push({
        key: "previousProduct",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "previousProductItemId", above.previousProductItemId ?? null);
          onChangeRow(rowIndex, "previousProductName", above.previousProductName ?? "");
        }
      });
      if (isPhyschem) {
        cols.push({
          key: "techniques",
          copyDown: (above, rowIndex) => {
            onChangeRow(rowIndex, "techniques", above.techniques ? [...above.techniques] : []);
          }
        });
      }
      cols.push({
        key: "previousProductBatchNumber",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "previousProductBatchNumber", above.previousProductBatchNumber ?? "");
        }
      });
    }
    if (category === "product") {
      cols.push({
        key: "productionStage",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "productionStage", above.productionStage ?? "");
        }
      });
    }
    if (isWater || isEM) {
      cols.push({
        key: "departmentId",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "departmentId", above.departmentId ?? "");
        }
      });
    }
    if (isAC) {
      cols.push({
        key: "machineId",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "machineId", above.machineId ?? "");
        }
      });
    }
    cols.push({
      key: "causeOfTestingId",
      copyDown: (above, rowIndex) => {
        onChangeRow(rowIndex, "causeOfTestingId", above.causeOfTestingId ?? "");
      }
    });
    if (!isEM && !isAC) {
      cols.push({
        key: "sampleQuantity",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "sampleQuantity", above.sampleQuantity ?? "");
        }
      });
    }
    cols.push({
      key: "sampledBy",
      copyDown: (above, rowIndex) => {
        onChangeRow(rowIndex, "sampledBy", above.sampledBy ?? "");
      }
    });
    if (customerColumn) {
      cols.push({ key: "customerId", isEditable: () => !customers.loading && !customers.error });
    }
    if (isItemBased) {
      cols.push({
        key: "batchNumber",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "batchNumber", above.batchNumber ?? "");
        }
      });
    }
    if (!isItemBased) {
      cols.push({
        key: "sampledAt",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "sampledAt", above.sampledAt ?? "");
        }
      });
    }
    cols.push({
      key: "controlNumber",
      copyDown: (above, rowIndex) => {
        onChangeRow(rowIndex, "controlNumber", above.controlNumber ?? "");
      }
    });
    if (isItemBased) {
      cols.push({
        key: "mfgDate",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "mfgDate", above.mfgDate ?? "");
        }
      });
      cols.push({
        key: "expDate",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "expDate", above.expDate ?? "");
        }
      });
      cols.push({
        key: "retentionQuantity",
        copyDown: (above, rowIndex) => {
          onChangeRow(rowIndex, "retentionQuantity", above.retentionQuantity ?? "");
          onChangeRow(rowIndex, "retentionQuantityUnit", above.retentionQuantityUnit ?? "");
        }
      });
    }
    return cols;
  }, [category, customerColumn, customers.error, customers.loading, isAC, isEM, isItemBased, isPhyschem, isWater, onChangeRow, showCoaColumn, showGradeColumn, showLabColumn]);

  const colIndexByKey = useMemo(() => {
    const map: Record<string, number> = {};
    columns.forEach((col, i) => {
      map[col.key] = i;
    });
    return map;
  }, [columns]);

  const { cellProps, focusCell } = useGridNavigation({
    rows: rows.length,
    cols: columns.length,
    isEditable: (r, c) => {
      const col = columns[c];
      const row = rows[r];
      if (!col || !row) return false;
      return col.isEditable ? col.isEditable(row) : true;
    },
    onCopyDown: (r, c) => {
      if (r <= 0) return;
      const col = columns[c];
      const above = rows[r - 1];
      if (!col || !above || !col.copyDown) return;
      col.copyDown(above, r);
    },
    onSave
  });

  // Paste: positional, from the focused cell's column, onto the text and date
  // columns only. The preview must be accepted before anything reaches the grid.
  const [pasteRequest, setPasteRequest] = useState<{ cells: string[][]; row: number; col: number } | null>(null);

  const handlePaste = (e: ClipboardEvent<HTMLElement>) => {
    if (receivedByRow) return;
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-grid-cell]");
    const position = cell?.dataset.gridCell?.split(":").map(Number);
    if (!position || position.length !== 2) return;
    const cells = parseClipboardTable(e.clipboardData.getData("text/plain"));
    // A single value is an ordinary paste into the focused field.
    if (cells.length === 0) return;
    e.preventDefault();
    setPasteRequest({ cells, row: position[0], col: position[1] });
  };

  const pastePlan = useMemo<PastePlan | null>(() => {
    if (!pasteRequest) return null;
    const pasteableColumns = getPasteableColumns(t);
    const choiceLabels = getChoiceColumnLabels(t);
    const fromFocus = columns.map((col, index) => ({ col, index })).filter(({ index }) => index >= pasteRequest.col);
    const fillable = fromFocus.filter(({ col }) => isPasteableKey(col.key));
    const width = pasteRequest.cells.reduce((max, r) => Math.max(max, r.length), 0);
    const used = fillable.slice(0, width);
    const lastUsedIndex = used.length > 0 ? used[used.length - 1].index : -1;
    const notPasted = fromFocus
      .filter(({ col, index }) => index < lastUsedIndex && !isPasteableKey(col.key))
      .map(({ col }) => choiceLabels[col.key] ?? col.key);
    const pasteColumns: PasteColumn[] = [];
    for (const { col } of fillable) {
      if (isPasteableKey(col.key)) pasteColumns.push(pasteableColumns[col.key]);
    }
    return {
      title: t("paste.title"),
      maxRows: MAX_RECEIVE_ROWS - pasteRequest.row,
      columns: pasteColumns,
      notPasted
    };
  }, [pasteRequest, columns, t]);

  const acceptPaste = (accepted: PasteAcceptedRow[]) => {
    if (!pasteRequest) return;
    const missing = pasteRequest.row + accepted.length - rows.length;
    for (let i = 0; i < missing; i++) onAddRow();
    accepted.forEach((r, i) => {
      for (const [key, value] of Object.entries(r.values)) {
        if (isPasteableKey(key)) onChangeRow(pasteRequest.row + i, key, value);
      }
    });
    setPasteRequest(null);
  };

  const lastFocusedNonce = useRef<number>(-1);
  useEffect(() => {
    if (!focusErrorTarget || focusErrorTarget.nonce === lastFocusedNonce.current) return;
    lastFocusedNonce.current = focusErrorTarget.nonce;
    const key =
      focusErrorTarget.field === "previousProductItemId" || focusErrorTarget.field === "previousProductName"
        ? "previousProduct"
        : focusErrorTarget.field === "waterDepartmentId"
        ? "departmentId"
        : focusErrorTarget.field;
    const colIdx = colIndexByKey[key];
    if (colIdx !== undefined) {
      focusCell(focusErrorTarget.row, colIdx);
    }
  }, [focusErrorTarget, colIndexByKey, focusCell]);

  const labDisplayName = (code: "MICRO" | "FP", sectionName?: string) =>
    sectionName ? sectionName.replace(" Laboratory", "") : t(`grid.labShort.${code}`);

  const atRowLimit = rows.length >= MAX_RECEIVE_ROWS;
  const addRowLimitId = "receive-add-row-limit-reason";

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {(isEM || isAC || isWater) && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 1,
            p: 1.25,
            bgcolor: theme.custom.status.inconclusive.bg,
            borderRadius: 1.5,
            border: "1px solid",
            borderColor: theme.custom.status.inconclusive.border
          }}
        >
          <InfoOutlinedIcon sx={{ fontSize: 18, color: theme.custom.status.inconclusive.text }} />
          <Typography sx={{ fontSize: 12, color: theme.custom.status.inconclusive.text, fontWeight: 500 }}>
            {isEM
              ? t("grid.prepNoticeEm")
              : isAC
              ? t("grid.prepNoticeAc")
              : t("grid.prepNoticeWater")}
          </Typography>
        </Box>
      )}

      <Paper
        elevation={0}
        sx={{
          border: "1px solid",
          borderColor: "divider",
          borderRadius: 2,
          overflow: "hidden",
          bgcolor: "background.paper"
        }}
      >
        <Box sx={{ overflowX: "auto", maxHeight: "55vh" }} onPaste={handlePaste}>
          <Table size="small" stickyHeader sx={{ minWidth: (showLabColumn ? (showGradeColumn ? 1360 : 1180) : isItemBased || isAC ? (showGradeColumn ? 1200 : 1040) : 780) + (showCoaColumn ? 200 : 0), "& th, & td": { px: 1 } }}>
            <TableHead>
              <TableRow sx={[tableHeadSx, { "& th": { fontWeight: 700, fontSize: 12, py: 1.25 } }]}>
                <TableCell sx={{ width: 40 }}>{t("grid.headers.rowNumber")}</TableCell>

                {isItemBased && (
                  <TableCell sx={{ minWidth: 180 }}>
                    {t("grid.headers.item")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                {showLabColumn && (
                  <TableCell sx={{ minWidth: 170 }}>
                    {t("grid.headers.laboratories")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                {showGradeColumn && (
                  <TableCell sx={{ minWidth: 150 }}>
                    {t("grid.headers.grade")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                {showCoaColumn && <TableCell sx={{ minWidth: 190 }}>{t("grid.headers.supplierCoa")}</TableCell>}

                {isAC && (
                  <>
                    <TableCell sx={{ minWidth: 190 }}>
                      {t("grid.headers.previousProduct")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                    </TableCell>
                    {isPhyschem && (
                      <TableCell sx={{ minWidth: 200 }}>
                        {t("grid.headers.techniques")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                      </TableCell>
                    )}
                    <TableCell sx={{ minWidth: 140 }}>
                      {t("grid.headers.previousBatch")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                    </TableCell>
                  </>
                )}

                {category === "product" && (
                  <TableCell sx={{ minWidth: 120 }}>
                    {t("grid.headers.productionStage")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                {isWater && (
                  <TableCell sx={{ minWidth: 170 }}>
                    {t("grid.headers.department")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                {isEM && (
                  <TableCell sx={{ minWidth: 170 }}>
                    {t("grid.headers.department")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                {isAC && (
                  <TableCell sx={{ minWidth: 170 }}>
                    {t("grid.headers.machine")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                <TableCell sx={{ minWidth: 150 }}>
                  {t("grid.headers.causeOfTesting")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                </TableCell>

                {!isEM && !isAC && (
                  <TableCell sx={{ minWidth: 110 }}>{t("grid.headers.quantity")}</TableCell>
                )}

                <TableCell sx={{ minWidth: 145 }}>
                  {t("grid.headers.sampledBy")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                </TableCell>

                {customerColumn && <TableCell sx={{ minWidth: 190 }}>{t("publicApi:customer")}</TableCell>}

                {isItemBased && (
                  <TableCell sx={{ minWidth: 120 }}>
                    {t("grid.headers.batchNo")} <span style={{ color: theme.custom.status.detected.text }}>*</span>
                  </TableCell>
                )}

                {!isItemBased && <TableCell sx={{ minWidth: 180 }}>{t("grid.headers.sampledAt")}</TableCell>}

                {/* The server requires both for item-based samples (ReceiveSampleValidator). */}
                <TableCell sx={{ minWidth: 120 }}>
                  {t("grid.headers.controlNo")}{isItemBased && <> <span style={{ color: theme.custom.status.detected.text }}>*</span></>}
                </TableCell>

                {isItemBased && (
                  <>
                    <TableCell sx={{ minWidth: 135 }}>{t("grid.headers.mfgDate")}</TableCell>
                    <TableCell sx={{ minWidth: 135 }}>{t("grid.headers.expDate")}</TableCell>
                    <TableCell sx={{ minWidth: 170 }}>{t("grid.headers.retentionQuantity")}</TableCell>
                  </>
                )}

                <TableCell align="center" sx={{ width: 50 }}>
                  {t("grid.headers.action")}
                </TableCell>
              </TableRow>
            </TableHead>

            <TableBody>
              {rows.map((row, idx) => {
                const errors = row.errors || {};

                return (
                  <TableRow
                    key={row.id}
                    sx={{
                      "&:hover": { bgcolor: "action.hover" },
                      "& td": { py: 1 }
                    }}
                  >
                    {/* Row Index */}
                    <TableCell sx={{ fontWeight: 600, fontSize: 12, color: "text.secondary" }}>
                      {idx + 1}
                      {receivedByRow?.[idx] && (
                        <Typography sx={{ fontSize: 11, color: theme.custom.status.notDetected.text, fontWeight: 600 }}>
                          <Ltr>{receivedByRow[idx].referenceNumber}</Ltr>
                        </Typography>
                      )}
                    </TableCell>

                    {/* Item (for Product, RM, PM) */}
                    {isItemBased && (
                      <TableCell {...cellProps(idx, colIndexByKey.itemId)}>
                        <Select
                          size="small"
                          fullWidth
                          displayEmpty
                          value={row.itemId ?? ""}
                          error={Boolean(errors.itemId)}
                          onChange={(e) => {
                            onChangeRow(idx, "itemId", e.target.value as number | "");
                            // A different item can have a different set of
                            // labs - clear the stale choice so it re-defaults.
                            onChangeRow(idx, "targetSectionIds", undefined);
                            onChangeRow(idx, "gradeOptions", undefined);
                            onChangeRow(idx, "grade", "");
                          }}
                          sx={{ fontSize: 12 }}
                          SelectDisplayProps={{
                            "aria-describedby": errors.itemId ? cellErrorId(idx, "itemId") : undefined
                          }}
                          inputProps={{ "aria-label": t("grid.aria.item", { number: idx + 1 }) }}
                        >
                          <MenuItem value="">
                            <em style={{ color: theme.palette.text.secondary }}>{t("grid.selectItem")}</em>
                          </MenuItem>
                          {masterData.items.map((i) => (
                            <MenuItem key={i.id} value={i.id}>
                              {i.name}
                            </MenuItem>
                          ))}
                        </Select>
                        <CellError rowIdx={idx} field="itemId" message={errors.itemId} />
                      </TableCell>
                    )}

                    {/* Laboratories (choose mode only) */}
                    {showLabColumn && (
                      <TableCell {...cellProps(idx, colIndexByKey.targetSectionIds)}>
                        {!row.itemId ? (
                          <Typography sx={{ fontSize: 12, color: "text.disabled" }}>
                            {t("grid.selectItemFirst")}
                          </Typography>
                        ) : loadingItemIds.has(String(row.itemId)) ? (
                          <CircularProgress size={16} />
                        ) : (
                          <FormGroup row aria-describedby={errors.targetSectionIds ? cellErrorId(idx, "targetSectionIds") : undefined}>
                            {ALL_LAB_CODES.map((code) => {
                              const options = labOptionsByItem[String(row.itemId)] || [];
                              const option = options.find((o) => o.sectionCode === code);
                              const checked = Boolean(option && row.targetSectionIds?.includes(option.sectionId));
                              const label = labDisplayName(code, option?.sectionName);
                              return (
                                <FormControlLabel
                                  key={code}
                                  sx={{ mr: 1.5 }}
                                  control={
                                    <Checkbox
                                      size="small"
                                      disabled={!option}
                                      checked={checked}
                                      onChange={(e) => {
                                        if (!option) return;
                                        const current = row.targetSectionIds || [];
                                        const next = e.target.checked
                                          ? [...current, option.sectionId]
                                          : current.filter((id) => id !== option.sectionId);
                                        onChangeRow(idx, "targetSectionIds", next);
                                      }}
                                    />
                                  }
                                  label={
                                    <Typography sx={{ fontSize: 12, color: option ? "text.primary" : "text.disabled" }}>
                                      {label} (<Ltr>{option?.testCount ?? 0}</Ltr>)
                                    </Typography>
                                  }
                                />
                              );
                            })}
                          </FormGroup>
                        )}
                        <CellError rowIdx={idx} field="targetSectionIds" message={errors.targetSectionIds} />
                      </TableCell>
                    )}

                    {/* Grade stated on the supplier's CoA (only for items with graded specifications) */}
                    {showGradeColumn && (
                      <TableCell {...cellProps(idx, colIndexByKey.grade)}>
                        {row.gradeOptions && row.gradeOptions.length > 0 ? (
                          <>
                            <Select
                              size="small"
                              fullWidth
                              displayEmpty
                              value={row.grade ?? ""}
                              error={Boolean(errors.grade)}
                              onChange={(e) => onChangeRow(idx, "grade", e.target.value)}
                              sx={{ fontSize: 12 }}
                              SelectDisplayProps={{
                                "aria-describedby": errors.grade ? cellErrorId(idx, "grade") : undefined
                              }}
                              inputProps={{ "aria-label": t("grid.aria.grade", { number: idx + 1 }) }}
                            >
                              <MenuItem value="">
                                <em style={{ color: theme.palette.text.secondary }}>{t("grid.selectGrade")}</em>
                              </MenuItem>
                              {row.gradeOptions.map((g) => (
                                <MenuItem key={g} value={g}>
                                  {g}
                                </MenuItem>
                              ))}
                            </Select>
                            {errors.grade ? (
                              <CellError rowIdx={idx} field="grade" message={errors.grade} />
                            ) : (
                              <Typography sx={{ fontSize: 11, color: "text.secondary", mt: 0.25 }}>
                                {t("grid.gradeHint")}
                              </Typography>
                            )}
                          </>
                        ) : (
                          <Typography sx={{ fontSize: 12, color: "text.disabled" }}>-</Typography>
                        )}
                      </TableCell>
                    )}

                    {/* Supplier CoA (optional; uploaded once the sample exists) */}
                    {showCoaColumn && (
                      <TableCell {...cellProps(idx, colIndexByKey.coaFile)}>
                        <Button component="label" size="small" variant="outlined" sx={{ textTransform: "none", fontSize: 12, maxWidth: 190 }}>
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {row.coaFile ? row.coaFile.name : t("grid.attachCoa")}
                          </span>
                          <input
                            type="file"
                            hidden
                            accept=".pdf,.jpg,.jpeg,.png,.webp,.tiff"
                            aria-label={t("grid.aria.coa", { number: idx + 1 })}
                            onChange={(e) => onChangeRow(idx, "coaFile", e.target.files?.[0] ?? null)}
                          />
                        </Button>
                        {coaErrorByRow?.[idx] && (
                          <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, mt: 0.5 }}>
                            <Typography sx={{ fontSize: 11, color: theme.custom.status.detected.text }}>
                              {t("grid.coaFailed")}
                            </Typography>
                            {onRetryCoa && (
                              <Button
                                size="small"
                                variant="text"
                                disabled={retryingCoaRow === idx}
                                onClick={() => onRetryCoa(idx)}
                                sx={{ fontSize: 11, minWidth: 0, p: 0.25, textTransform: "none" }}
                              >
                                {t("grid.retry")}
                              </Button>
                            )}
                          </Box>
                        )}
                      </TableCell>
                    )}

                    {/* Previous Product & Previous Batch No (for After Cleaning) */}
                    {isAC && (
                      <>
                        <TableCell {...cellProps(idx, colIndexByKey.previousProduct)}>
                          {isPhyschem ? (
                            <Autocomplete
                              size="small"
                              fullWidth
                              options={masterData.items}
                              getOptionLabel={(o) => (typeof o === "string" ? o : o.name ?? "")}
                              value={masterData.items.find((i) => i.id === row.previousProductItemId) ?? null}
                              onChange={(_, val) => {
                                onChangeRow(idx, "previousProductItemId", val ? val.id : null);
                                onChangeRow(idx, "previousProductName", val ? val.name : "");
                              }}
                              isOptionEqualToValue={(a, b) => a.id === b.id}
                              renderInput={(params) => (
                                <TextField
                                  {...params}
                                  placeholder={t("grid.selectFinishedProduct")}
                                  error={Boolean(errors.previousProductItemId || errors.previousProductName)}
                                  slotProps={{
                                    ...params.slotProps,
                                    htmlInput: {
                                      ...params.slotProps.htmlInput,
                                      "aria-label": t("grid.aria.previousProduct", { number: idx + 1 }),
                                      "aria-describedby": errors.previousProductItemId
                                        ? cellErrorId(idx, "previousProductItemId")
                                        : errors.previousProductName
                                        ? cellErrorId(idx, "previousProductName")
                                        : undefined,
                                      style: { fontSize: 12 }
                                    }
                                  }}
                                />
                              )}
                            />
                          ) : (
                            <Autocomplete
                              freeSolo
                              size="small"
                              fullWidth
                              options={masterData.items}
                              getOptionLabel={(o) => (typeof o === "string" ? o : o.name ?? "")}
                              value={
                                masterData.items.find((i) => i.id === row.previousProductItemId) ??
                                row.previousProductName ??
                                ""
                              }
                              onChange={(_, val) => {
                                if (typeof val === "string") {
                                  onChangeRow(idx, "previousProductItemId", null);
                                  onChangeRow(idx, "previousProductName", val);
                                } else if (val) {
                                  onChangeRow(idx, "previousProductItemId", val.id);
                                  onChangeRow(idx, "previousProductName", val.name);
                                } else {
                                  onChangeRow(idx, "previousProductItemId", null);
                                  onChangeRow(idx, "previousProductName", "");
                                }
                              }}
                              onInputChange={(_, val, reason) => {
                                if (reason === "input") {
                                  onChangeRow(idx, "previousProductItemId", null);
                                  onChangeRow(idx, "previousProductName", val);
                                }
                              }}
                              renderInput={(params) => (
                                <TextField
                                  {...params}
                                  placeholder={t("grid.previousProductPlaceholder")}
                                  error={Boolean(errors.previousProductName)}
                                  slotProps={{
                                    ...params.slotProps,
                                    htmlInput: {
                                      ...params.slotProps.htmlInput,
                                      "aria-label": t("grid.aria.previousProductName", { number: idx + 1 }),
                                      "aria-describedby": errors.previousProductName
                                        ? cellErrorId(idx, "previousProductName")
                                        : undefined,
                                      style: { fontSize: 12 }
                                    }
                                  }}
                                />
                              )}
                            />
                          )}
                          <CellError
                            rowIdx={idx}
                            field={errors.previousProductItemId ? "previousProductItemId" : "previousProductName"}
                            message={errors.previousProductItemId || errors.previousProductName}
                          />
                        </TableCell>
                        {isPhyschem && (
                          <TableCell {...cellProps(idx, colIndexByKey.techniques)}>
                            <FormGroup
                              sx={{ display: "grid", gridTemplateColumns: "auto auto", justifyContent: "start", columnGap: 1 }}
                              aria-describedby={errors.techniques ? cellErrorId(idx, "techniques") : undefined}
                            >
                              {CLEANING_TECHNIQUES.map((tech) => (
                                <FormControlLabel
                                  key={tech}
                                  control={
                                    <Checkbox
                                      size="small"
                                      checked={(row.techniques ?? []).includes(tech)}
                                      onChange={(e) => {
                                        const current = row.techniques ?? [];
                                        const next = e.target.checked
                                          ? [...current, tech]
                                          : current.filter((item) => item !== tech);
                                        onChangeRow(idx, "techniques", next);
                                      }}
                                      slotProps={{
                                        input: {
                                          "aria-label": t("grid.aria.technique", { number: idx + 1, tech: tech === "Other" ? t("grid.otherTests") : tech }),
                                          "aria-describedby": tech === "Other" ? `other-tests-hint-${idx}` : undefined
                                        }
                                      }}
                                    />
                                  }
                                  label={
                                    tech === "Other" ? (
                                      <Box>
                                        <Typography sx={{ fontSize: 12 }}>{t("grid.otherTests")}</Typography>
                                        <Typography id={`other-tests-hint-${idx}`} sx={{ fontSize: 12, color: "text.secondary" }}>{t("grid.otherTestsHint")}</Typography>
                                      </Box>
                                    ) : (
                                      <Typography sx={{ fontSize: 12 }}>{tech}</Typography>
                                    )
                                  }
                                  sx={{ mr: 1 }}
                                />
                              ))}
                            </FormGroup>
                            <CellError rowIdx={idx} field="techniques" message={errors.techniques} />
                          </TableCell>
                        )}
                        <TableCell {...cellProps(idx, colIndexByKey.previousProductBatchNumber)}>
                          <TextField
                            size="small"
                            fullWidth
                            placeholder={t("grid.prevBatchPlaceholder")}
                            value={row.previousProductBatchNumber ?? ""}
                            error={Boolean(errors.previousProductBatchNumber)}
                            onChange={(e) => onChangeRow(idx, "previousProductBatchNumber", e.target.value)}
                            slotProps={{
                              htmlInput: {
                                "aria-label": t("grid.aria.previousBatch", { number: idx + 1 }),
                                "aria-describedby": errors.previousProductBatchNumber
                                  ? cellErrorId(idx, "previousProductBatchNumber")
                                  : undefined,
                                style: { fontSize: 12 }
                              }
                            }}
                          />
                          <CellError rowIdx={idx} field="previousProductBatchNumber" message={errors.previousProductBatchNumber} />
                        </TableCell>
                      </>
                    )}

                    {/* Production Stage (for Product only) */}
                    {category === "product" && (
                      <TableCell {...cellProps(idx, colIndexByKey.productionStage)}>
                        <Select
                          size="small"
                          fullWidth
                          displayEmpty
                          value={row.productionStage ?? ""}
                          error={Boolean(errors.productionStage)}
                          onChange={(e) => onChangeRow(idx, "productionStage", e.target.value)}
                          sx={{ fontSize: 12 }}
                          SelectDisplayProps={{
                            "aria-describedby": errors.productionStage ? cellErrorId(idx, "productionStage") : undefined
                          }}
                          inputProps={{ "aria-label": t("grid.aria.stage", { number: idx + 1 }) }}
                        >
                          <MenuItem value="">
                            <em style={{ color: theme.palette.text.secondary }}>{t("grid.stagePlaceholder")}</em>
                          </MenuItem>
                          {masterData.productionStages.map((s) => (
                            <MenuItem key={s.id} value={s.name}>
                              {s.name}
                            </MenuItem>
                          ))}
                        </Select>
                        <CellError rowIdx={idx} field="productionStage" message={errors.productionStage} />
                      </TableCell>
                    )}

                    {/* Department (for Water) */}
                    {isWater && (
                      <TableCell {...cellProps(idx, colIndexByKey.departmentId)}>
                        <Select
                          size="small"
                          fullWidth
                          displayEmpty
                          value={row.departmentId ?? ""}
                          error={Boolean(errors.departmentId)}
                          onChange={(e) => onChangeRow(idx, "departmentId", e.target.value as number | "")}
                          sx={{ fontSize: 12 }}
                          SelectDisplayProps={{
                            "aria-describedby": errors.departmentId ? cellErrorId(idx, "departmentId") : undefined
                          }}
                          inputProps={{ "aria-label": t("grid.aria.department", { number: idx + 1 }) }}
                        >
                          <MenuItem value="">
                            <em style={{ color: theme.palette.text.secondary }}>{t("grid.selectDepartment")}</em>
                          </MenuItem>
                          {masterData.waterDepartments.map((d) => (
                            <MenuItem key={d.id} value={d.id}>
                              {d.name}
                            </MenuItem>
                          ))}
                        </Select>
                        <CellError rowIdx={idx} field="departmentId" message={errors.departmentId} />
                      </TableCell>
                    )}

                    {/* Department (for EM) */}
                    {isEM && (
                      <TableCell {...cellProps(idx, colIndexByKey.departmentId)}>
                        <Select
                          size="small"
                          fullWidth
                          displayEmpty
                          value={row.departmentId ?? ""}
                          error={Boolean(errors.departmentId)}
                          onChange={(e) => onChangeRow(idx, "departmentId", e.target.value as number | "")}
                          sx={{ fontSize: 12 }}
                          SelectDisplayProps={{
                            "aria-describedby": errors.departmentId ? cellErrorId(idx, "departmentId") : undefined
                          }}
                          inputProps={{ "aria-label": t("grid.aria.department", { number: idx + 1 }) }}
                        >
                          <MenuItem value="">
                            <em style={{ color: theme.palette.text.secondary }}>{t("grid.selectDepartment")}</em>
                          </MenuItem>
                          {masterData.departments.map((d) => (
                            <MenuItem key={d.id} value={d.id}>
                              {d.name}
                            </MenuItem>
                          ))}
                        </Select>
                        <CellError rowIdx={idx} field="departmentId" message={errors.departmentId} />
                      </TableCell>
                    )}

                    {/* Machine (for After Cleaning) */}
                    {isAC && (
                      <TableCell {...cellProps(idx, colIndexByKey.machineId)}>
                        <Select
                          size="small"
                          fullWidth
                          displayEmpty
                          value={row.machineId ?? ""}
                          error={Boolean(errors.machineId)}
                          onChange={(e) => onChangeRow(idx, "machineId", e.target.value as number | "")}
                          sx={{ fontSize: 12 }}
                          SelectDisplayProps={{
                            "aria-describedby": errors.machineId ? cellErrorId(idx, "machineId") : undefined
                          }}
                          inputProps={{ "aria-label": t("grid.aria.machine", { number: idx + 1 }) }}
                        >
                          <MenuItem value="">
                            <em style={{ color: theme.palette.text.secondary }}>{t("grid.selectMachine")}</em>
                          </MenuItem>
                          {masterData.machines.map((m) => (
                            <MenuItem key={m.id} value={m.id}>
                              {m.name}
                            </MenuItem>
                          ))}
                        </Select>
                        <CellError rowIdx={idx} field="machineId" message={errors.machineId} />
                      </TableCell>
                    )}

                    {/* Cause of Testing */}
                    <TableCell {...cellProps(idx, colIndexByKey.causeOfTestingId)}>
                      <LastChoiceField
                        kind="field"
                        isDefault={Boolean(idx === 0 && firstRowDefaults?.causeOfTestingId)}
                      >
                        <Select
                          size="small"
                          fullWidth
                          displayEmpty
                          value={row.causeOfTestingId ?? ""}
                          error={Boolean(errors.causeOfTestingId)}
                          onChange={(e) => onChangeRow(idx, "causeOfTestingId", e.target.value as number | "")}
                          sx={{ fontSize: 12 }}
                          SelectDisplayProps={{
                            "aria-describedby": errors.causeOfTestingId ? cellErrorId(idx, "causeOfTestingId") : undefined
                          }}
                          inputProps={{ "aria-label": t("grid.aria.cause", { number: idx + 1 }) }}
                        >
                          <MenuItem value="">
                            <em style={{ color: theme.palette.text.secondary }}>{t("grid.causePlaceholder")}</em>
                          </MenuItem>
                          {masterData.causes.map((c) => (
                            <MenuItem key={c.id} value={c.id}>
                              {c.name}
                            </MenuItem>
                          ))}
                        </Select>
                      </LastChoiceField>
                      <CellError rowIdx={idx} field="causeOfTestingId" message={errors.causeOfTestingId} />
                    </TableCell>

                    {/* Sample Quantity */}
                    {!isEM && !isAC && (
                      <TableCell {...cellProps(idx, colIndexByKey.sampleQuantity)}>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder={t("grid.quantityPlaceholder")}
                          value={row.sampleQuantity ?? ""}
                          error={Boolean(errors.sampleQuantity)}
                          onChange={(e) => onChangeRow(idx, "sampleQuantity", e.target.value)}
                          slotProps={{
                            htmlInput: {
                              "aria-label": t("grid.aria.quantity", { number: idx + 1 }),
                              "aria-describedby": errors.sampleQuantity ? cellErrorId(idx, "sampleQuantity") : undefined,
                              style: { fontSize: 12 }
                            }
                          }}
                        />
                        <CellError rowIdx={idx} field="sampleQuantity" message={errors.sampleQuantity} />
                      </TableCell>
                    )}

                    {/* Sampled By */}
                    <TableCell {...cellProps(idx, colIndexByKey.sampledBy)}>
                      <LastChoiceField
                        kind="field"
                        isDefault={Boolean(idx === 0 && firstRowDefaults?.sampledBy)}
                      >
                        <Autocomplete
                          freeSolo
                          size="small"
                          options={masterData.samplers.map((s) => s.name)}
                          inputValue={row.sampledBy ?? ""}
                          onInputChange={(_, v) => {
                            if (v !== (row.sampledBy ?? "")) {
                              onChangeRow(idx, "sampledBy", v);
                            }
                          }}
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              placeholder={t("grid.sampledByPlaceholder")}
                              error={Boolean(errors.sampledBy)}
                              slotProps={{
                                ...params.slotProps,
                                htmlInput: {
                                  ...params.slotProps.htmlInput,
                                  "aria-label": t("grid.aria.sampledBy", { number: idx + 1 }),
                                  "aria-describedby": errors.sampledBy ? cellErrorId(idx, "sampledBy") : undefined,
                                  style: { fontSize: 12 }
                                }
                              }}
                            />
                          )}
                        />
                      </LastChoiceField>
                      <CellError rowIdx={idx} field="sampledBy" message={errors.sampledBy} />
                    </TableCell>

                    {customerColumn && <TableCell {...cellProps(idx, colIndexByKey.customerId)}>
                      {!receivedByRow && <CustomerPicker row={idx + 1} options={customers} value={row.customerId ?? null}
                        existing={row.customerId} onChange={value => onChangeRow(idx, "customerId", value)} />}
                    </TableCell>}

                    {/* Batch Number */}
                    {isItemBased && (
                      <TableCell {...cellProps(idx, colIndexByKey.batchNumber)}>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder={t("grid.batchPlaceholder")}
                          value={row.batchNumber ?? ""}
                          error={Boolean(errors.batchNumber)}
                          onChange={(e) => onChangeRow(idx, "batchNumber", e.target.value)}
                          slotProps={{
                            htmlInput: {
                              "aria-label": t("grid.aria.batch", { number: idx + 1 }),
                              "aria-describedby": errors.batchNumber ? cellErrorId(idx, "batchNumber") : undefined,
                              style: { fontSize: 12 }
                            }
                          }}
                        />
                        <CellError rowIdx={idx} field="batchNumber" message={errors.batchNumber} />
                      </TableCell>
                    )}

                    {!isItemBased && (
                      <TableCell {...cellProps(idx, colIndexByKey.sampledAt)}>
                        <TextField
                          type="datetime-local"
                          size="small"
                          fullWidth
                          value={row.sampledAt ?? ""}
                          error={Boolean(errors.sampledAt)}
                          onChange={(e) => onChangeRow(idx, "sampledAt", e.target.value)}
                          slotProps={{
                            htmlInput: {
                              "aria-label": t("grid.aria.sampledAt", { number: idx + 1 }),
                              "aria-describedby": errors.sampledAt ? cellErrorId(idx, "sampledAt") : undefined,
                              style: { fontSize: 12 }
                            }
                          }}
                        />
                        <CellError rowIdx={idx} field="sampledAt" message={errors.sampledAt} />
                      </TableCell>
                    )}

                    {/* Control Number */}
                    <TableCell {...cellProps(idx, colIndexByKey.controlNumber)}>
                      <TextField
                        size="small"
                        fullWidth
                        placeholder={t("grid.controlPlaceholder")}
                        value={row.controlNumber ?? ""}
                        error={Boolean(errors.controlNumber)}
                        onChange={(e) => onChangeRow(idx, "controlNumber", e.target.value)}
                        slotProps={{
                          htmlInput: {
                            "aria-label": t("grid.aria.control", { number: idx + 1 }),
                            "aria-describedby": errors.controlNumber ? cellErrorId(idx, "controlNumber") : undefined,
                            style: { fontSize: 12 }
                          }
                        }}
                      />
                      <CellError rowIdx={idx} field="controlNumber" message={errors.controlNumber} />
                    </TableCell>

                    {/* Mfg Date & Exp Date */}
                    {isItemBased && (
                      <>
                        <TableCell {...cellProps(idx, colIndexByKey.mfgDate)}>
                          <DateField
                            fullWidth
                            value={row.mfgDate ?? ""}
                            error={Boolean(errors.mfgDate)}
                            onChange={(v) => onChangeRow(idx, "mfgDate", v)}
                            onIncompleteChange={(b) => onChangeRow(idx, "mfgDateIncomplete", b)}
                            ariaLabel={t("grid.aria.mfgDate", { number: idx + 1 })}
                            ariaDescribedBy={errors.mfgDate ? cellErrorId(idx, "mfgDate") : undefined}
                          />
                          <CellError rowIdx={idx} field="mfgDate" message={errors.mfgDate} />
                        </TableCell>
                        <TableCell {...cellProps(idx, colIndexByKey.expDate)}>
                          <DateField
                            fullWidth
                            value={row.expDate ?? ""}
                            error={Boolean(errors.expDate)}
                            onChange={(v) => onChangeRow(idx, "expDate", v)}
                            onIncompleteChange={(b) => onChangeRow(idx, "expDateIncomplete", b)}
                            ariaLabel={t("grid.aria.expDate", { number: idx + 1 })}
                            ariaDescribedBy={errors.expDate ? cellErrorId(idx, "expDate") : undefined}
                          />
                          <CellError rowIdx={idx} field="expDate" message={errors.expDate} />
                        </TableCell>
                        <TableCell {...cellProps(idx, colIndexByKey.retentionQuantity)}>
                          <Box sx={{ display: "flex", gap: 0.75, alignItems: "center" }}>
                            <TextField
                              size="small"
                              placeholder={t("grid.retentionQuantityPlaceholder")}
                              value={row.retentionQuantity ?? ""}
                              error={Boolean(errors.retentionQuantity)}
                              onChange={(e) => onChangeRow(idx, "retentionQuantity", e.target.value)}
                              sx={{ width: 84 }}
                              slotProps={{
                                htmlInput: {
                                  "aria-label": t("grid.aria.retentionQuantity", { number: idx + 1 }),
                                  "aria-describedby": errors.retentionQuantity ? cellErrorId(idx, "retentionQuantity") : undefined,
                                  style: { fontSize: 12 }
                                }
                              }}
                            />
                            <Select
                              size="small"
                              displayEmpty
                              value={row.retentionQuantityUnit ?? ""}
                              error={Boolean(errors.retentionQuantityUnit)}
                              onChange={(e) => onChangeRow(idx, "retentionQuantityUnit", e.target.value as string)}
                              sx={{ width: 72, fontSize: 12 }}
                              SelectDisplayProps={{
                                "aria-describedby": errors.retentionQuantityUnit ? cellErrorId(idx, "retentionQuantityUnit") : undefined
                              }}
                              inputProps={{ "aria-label": t("grid.aria.retentionUnit", { number: idx + 1 }) }}
                            >
                              <MenuItem value="">
                                <em style={{ color: theme.palette.text.secondary }}>{t("grid.retentionUnitPlaceholder")}</em>
                              </MenuItem>
                              {RETAINED_QUANTITY_UNITS.map((u) => (
                                <MenuItem key={u} value={u}>
                                  {u}
                                </MenuItem>
                              ))}
                            </Select>
                          </Box>
                          <CellError rowIdx={idx} field="retentionQuantity" message={errors.retentionQuantity} />
                          <CellError rowIdx={idx} field="retentionQuantityUnit" message={errors.retentionQuantityUnit} />
                          {showLabColumn && row.retentionQuantity?.trim() && (() => {
                            const targets = (labOptionsByItem[String(row.itemId)] ?? []).filter(
                              (lab) => row.targetSectionIds?.includes(lab.sectionId)
                            );
                            if (targets.length < 2 || targets.some((lab) => lab.sectionCode.toUpperCase() === "FP")) return null;
                            const writable = targets.filter((lab) => lab.canWrite);
                            return (
                              <Select<number | "">
                                fullWidth
                                size="small"
                                displayEmpty
                                value={writable.some((lab) => lab.sectionId === row.retentionSectionId) ? row.retentionSectionId ?? "" : ""}
                                inputProps={{ "aria-label": t("grid.aria.retentionSection", { number: idx + 1 }) }}
                                onChange={(event) => onChangeRow(idx, "retentionSectionId", Number(event.target.value) || undefined)}
                              >
                                <MenuItem value="" disabled>{t("grid.retentionSectionPlaceholder")}</MenuItem>
                                {writable.map((lab) => <MenuItem key={lab.sectionId} value={lab.sectionId}>{lab.sectionName}</MenuItem>)}
                              </Select>
                            );
                          })()}
                        </TableCell>
                      </>
                    )}

                    {/* Action: Delete Row */}
                    <TableCell align="center">
                      <Tooltip title={rows.length === 1 ? t("grid.minOneRow") : t("grid.deleteRow")}>
                        <span>
                          <IconButton aria-label={rows.length === 1 ? t("grid.minOneRow") : t("grid.deleteRow")}
                            size="small"
                            disabled={rows.length === 1}
                            onClick={() => onDeleteRow(idx)}
                            sx={{
                              color: rows.length === 1 ? "text.disabled" : theme.custom.status.detected.text,
                              "&:hover": rows.length > 1 ? { bgcolor: theme.custom.status.detected.bg } : undefined
                            }}
                          >
                            <DeleteOutlineIcon sx={{ fontSize: 18 }} />
                          </IconButton>
                        </span>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      </Paper>

      {/* Add Another Sample Button */}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
        <Button
          variant="outlined"
          size="small"
          disabled={atRowLimit || Boolean(receivedByRow)}
          aria-describedby={atRowLimit ? addRowLimitId : undefined}
          onClick={onAddRow}
          startIcon={<AddIcon sx={{ fontSize: 18 }} />}
          sx={{
            borderColor: theme.palette.primary.main,
            color: theme.palette.primary.main,
            fontSize: 13,
            fontWeight: 600,
            py: 0.75,
            px: 2,
            "&:hover": {
              borderColor: theme.palette.primary.main,
              bgcolor: theme.custom.status.purple.bg
            }
          }}
        >
          {t("grid.addAnother")}
        </Button>
        <Typography variant="caption" color="text.secondary">
          {t("grid.pasteTip")}
        </Typography>
        {atRowLimit && (
          <Typography id={addRowLimitId} sx={{ fontSize: 12, color: "text.secondary" }}>
            {t("grid.maxRows", { max: MAX_RECEIVE_ROWS })}
          </Typography>
        )}
      </Box>
      {pasteRequest && pastePlan && (
        <PastePreviewDialog
          open
          plan={pastePlan}
          cells={pasteRequest.cells}
          onAccept={acceptPaste}
          onCancel={() => setPasteRequest(null)}
        />
      )}
    </Box>
  );
}
