import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow
} from "@mui/material";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { tableHeadSx } from "../../../../theme";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import type { AutoclaveProgramHistory } from "../services/EquipmentConfigurationService";

interface AutoclaveProgramHistoryDialogProps {
  open: boolean;
  programCode: string;
  loading: boolean;
  history: AutoclaveProgramHistory[] | null;
  loadError: string | null;
  onRetry?: () => void;
  onClose: () => void;
}

export function AutoclaveProgramHistoryDialog({
  open,
  programCode,
  loading,
  history,
  loadError,
  onRetry,
  onClose
}: AutoclaveProgramHistoryDialogProps) {
  const { t } = useTranslation("masterData");
  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      titleSx={{ fontWeight: 700 }}
      title={t("equipmentPage.autoclave.historyDialogTitle", { code: programCode })}
      actions={
        <Button onClick={onClose} variant="contained" sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
          {t("common.close")}
        </Button>
      }
    >
      {loading ? (
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 1.5, py: 4 }}>
          <CircularProgress size={20} />
          <span>{t("equipmentSettings.record.autoclave.historyLoading")}</span>
        </Box>
      ) : loadError || history === null ? (
        <Alert
          severity="error"
          role="alert"
          action={
            onRetry ? (
              <Button color="inherit" size="small" onClick={onRetry} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                {t("equipmentSettings.rulesRetry")}
              </Button>
            ) : undefined
          }
        >
          {loadError ?? t("equipmentSettings.record.autoclave.historyLoadError")}
        </Alert>
      ) : (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={tableHeadSx}>
                <TableCell>{t("equipmentPage.autoclave.historyColumns.dateTime")}</TableCell>
                <TableCell>{t("equipmentPage.autoclave.historyColumns.action")}</TableCell>
                <TableCell>{t("equipmentPage.autoclave.historyColumns.programName")}</TableCell>
                <TableCell>{t("equipmentPage.autoclave.historyColumns.loadType")}</TableCell>
                <TableCell align="right">{t("equipmentPage.autoclave.historyColumns.temperature")}</TableCell>
                <TableCell align="right">{t("equipmentPage.autoclave.historyColumns.cycleTime")}</TableCell>
                <TableCell>{t("equipmentPage.autoclave.historyColumns.status")}</TableCell>
                <TableCell>{t("equipmentPage.autoclave.historyColumns.changedBy")}</TableCell>
                <TableCell>{t("equipmentPage.autoclave.historyColumns.comment")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {history.map((h) => (
                <TableRow key={h.id}>
                  <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{formatDateTimeWithTimeZone(h.changedAt)}</TableCell>
                  <TableCell>
                    <StatusBadge
                      status={h.action === "Created" ? "Active" : "Info"}
                      label={t(`equipmentSettings.record.autoclave.historyActions.${h.action}`, { defaultValue: h.action })}
                    />
                  </TableCell>
                  <TableCell>{h.newProgramName}</TableCell>
                  <TableCell>{h.newLoadType}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("equipmentPage.tempValue", { value: h.newTemperature })}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("equipmentPage.autoclave.minUnit", { value: h.newCycleTimeMinutes })}</TableCell>
                  <TableCell><StatusBadge status={h.newIsActive ? "Active" : "Inactive"} label={h.newIsActive ? t("common.active") : t("common.inactive")} /></TableCell>
                  <TableCell>{h.changedByName}</TableCell>
                  <TableCell>{h.comment}</TableCell>
                </TableRow>
              ))}
              {history.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} align="center" sx={{ py: 3, color: "text.secondary" }}>
                    {t("equipmentSettings.record.autoclave.historyEmpty")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </FloatingDialog>
  );
}
