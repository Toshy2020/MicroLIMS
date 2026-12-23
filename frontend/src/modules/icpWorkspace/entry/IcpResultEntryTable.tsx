import { useMemo } from "react";
import { Chip, TextField, Typography } from "@mui/material";
import { DetailTable, type DetailColumn } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import type { IcpEntryElementDto, IcpTestMode } from "../types";

export interface IcpResultEntryTableProps {
  mode: IcpTestMode;
  elements: IcpEntryElementDto[];
  results: Record<number, string>;
  onResultChange: (icpTestElementId: number, value: string) => void;
  disabled?: boolean;
}

// One row per element the test reports: the target (assay), the instrument-reported ppm typed from the
// device report, and whether the run's calibration allows the element.
export function IcpResultEntryTable({ mode, elements, results, onResultChange, disabled = false }: IcpResultEntryTableProps) {
  const { t } = useTranslation("icpWorkspace");

  const columns = useMemo<DetailColumn<IcpEntryElementDto>[]>(() => {
    const cols: DetailColumn<IcpEntryElementDto>[] = [
      {
        key: "element",
        label: t("entry.resultTable.columns.element"),
        minWidth: 90,
        rowHeader: true,
        render: (el) => (
          <Typography variant="body2" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>
            <Ltr>{el.symbol}</Ltr>
          </Typography>
        )
      }
    ];

    if (mode === "Assay") {
      cols.push({
        key: "target",
        label: t("entry.resultTable.columns.target"),
        minWidth: 120,
        render: (el) => (
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
            <Ltr>{el.targetPpm ?? "—"}</Ltr>
          </Typography>
        )
      });
    }

    cols.push(
      {
        key: "instrumentResult",
        label: t("entry.resultTable.columns.instrumentResult"),
        minWidth: 200,
        render: (el) => (
          <TextField
            size="small"
            type="number"
            value={results[el.icpTestElementId] ?? ""}
            onChange={(e) => onResultChange(el.icpTestElementId, e.target.value)}
            disabled={disabled}
            placeholder="0.000"
            slotProps={{
              htmlInput: {
                min: 0,
                step: "any",
                style: { fontVariantNumeric: "tabular-nums" },
                "aria-label": t("entry.resultTable.resultAria", { symbol: el.symbol })
              }
            }}
            sx={{ width: 180 }}
          />
        )
      },
      {
        key: "calibration",
        label: t("entry.resultTable.columns.calibration"),
        minWidth: 160,
        render: (el) =>
          el.valid ? (
            <Chip size="small" color="success" variant="outlined" label={t("entry.resultTable.valid")} sx={{ fontWeight: 600 }} />
          ) : (
            <Chip
              size="small"
              color="error"
              variant="outlined"
              label={el.reason ?? t("entry.resultTable.notAvailable")}
              sx={{
                fontWeight: 600,
                height: "auto",
                "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere", py: 0.5 }
              }}
            />
          )
      }
    );

    return cols;
  }, [mode, results, onResultChange, disabled, t]);

  return (
    <DetailTable
      label={t("entry.samplePage.sectionResults")}
      columns={columns}
      rows={elements}
      getRowId={(el) => el.icpTestElementId}
      sx={{ borderRadius: 1.5 }}
    />
  );
}
