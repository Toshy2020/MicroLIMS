import {
  Alert,
  Box,
  CircularProgress,
  Link,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import { Link as RouterLink } from "react-router-dom";
import { DirectionalIcon } from "../../../../components/DirectionalIcon";
import { MetaBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { tableHeadSx } from "../../../../theme";
import { monospaceFontFamily } from "../../../../theme/palette";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../../utils/formatDate";
import type {
  ConfiguredEquipmentSummary,
  IncubatorSetPointHistory
} from "../services/EquipmentConfigurationService";
import { formatCdsSoftware, formatEquipmentType } from "./equipmentConstants";
import { EquipmentCalibrationDueCell, EquipmentStatusCell } from "./EquipmentSettingsCells";

function formatConnectionSettingsDisplay(raw: string | null | undefined, setLabel: string, notSetLabel: string): string {
  return raw && raw.trim() ? setLabel : notSetLabel;
}

function KeyValueRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "minmax(120px, 42%) 1fr", gap: 1.5, alignItems: "start" }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Box sx={{ fontSize: 14, minWidth: 0, overflowWrap: "anywhere" }}>{children}</Box>
    </Box>
  );
}

export function FromRegisterCard({
  equipment,
  showServiceStatus = true,
  showType = true,
  showSerial = true,
  showLink = true
}: {
  equipment: ConfiguredEquipmentSummary;
  showServiceStatus?: boolean;
  showType?: boolean;
  showSerial?: boolean;
  showLink?: boolean;
}) {
  const { t } = useTranslation("masterData");
  const registerPath =
    equipment.equipmentInventoryId != null
      ? `/inventory/equipment/${equipment.equipmentInventoryId}`
      : "/inventory/equipment";

  return (
    <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2 }}>
        {t("equipmentSettings.record.fromRegisterTitle")}
      </Typography>
      <Stack spacing={1.25}>
        {showType && (
          <KeyValueRow label={t("equipmentSettings.record.typeLabel")}>
            {formatEquipmentType(equipment.type, t)}
          </KeyValueRow>
        )}
        <KeyValueRow label={t("equipmentSettings.record.manufacturerLabel")}>
          {equipment.manufacturerName || equipment.vendor || t("common.dash")}
        </KeyValueRow>
        {showSerial && (
          <KeyValueRow label={t("equipmentSettings.record.serialLabel")}>
            <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>
              {equipment.serialNumber || t("common.dash")}
            </Box>
          </KeyValueRow>
        )}
        <KeyValueRow label={t("equipmentSettings.record.locationLabel")}>
          {equipment.inventoryLocation || equipment.location || t("common.dash")}
        </KeyValueRow>
        <KeyValueRow label={t("equipmentSettings.record.calibrationDueLabel")}>
          <EquipmentCalibrationDueCell item={equipment} />
        </KeyValueRow>
        {showServiceStatus && (
          <KeyValueRow label={t("equipmentSettings.record.serviceStatusLabel")}>
            <EquipmentStatusCell item={equipment} />
          </KeyValueRow>
        )}
        {showLink && equipment.isLinkedToRegister !== false && (
          <Box sx={{ pt: 0.5 }}>
            <Link
              component={RouterLink}
              to={registerPath}
              underline="always"
              sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, minHeight: { xs: 44, sm: undefined }, fontWeight: 600 }}
            >
              {t("equipmentSettings.record.openInRegister")}
              <DirectionalIcon><ArrowForwardIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
            </Link>
          </Box>
        )}
      </Stack>
    </Paper>
  );
}

export function IncubatorSettingsSection({
  equipment,
  history,
  historyLoading,
  historyError,
  showRegisterLink = true
}: {
  equipment: ConfiguredEquipmentSummary;
  history: IncubatorSetPointHistory[] | null;
  historyLoading: boolean;
  historyError: string | null;
  showRegisterLink?: boolean;
}) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const awaitingFirstHistory = historyLoading || (history === null && !historyError);
  const latest = history && history.length > 0 ? history[0] : null;
  const recent = history ? history.slice(0, 3) : null;

  return (
    <Stack spacing={2.5}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2.5 }}>
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2 }}>
            {t("equipmentSettings.record.incubator.title")}
          </Typography>
          <Box sx={{ p: 2, bgcolor: "action.hover", borderRadius: 2, mb: 2 }}>
            <Typography variant="caption" color="text.secondary">
              {t("equipmentSettings.record.incubator.currentSetPoint")}
            </Typography>
            <Typography
              sx={{
                fontSize: 30,
                fontWeight: 800,
                color: "primary.main",
                fontVariantNumeric: "tabular-nums"
              }}
            >
              {equipment.setPointTemperature != null
                ? t("equipmentPage.tempValue", { value: equipment.setPointTemperature })
                : t("equipmentSettings.record.incubator.notSet")}
            </Typography>
          </Box>
          <Stack spacing={1.25}>
            <KeyValueRow label={t("equipmentSettings.record.incubator.lastChanged")}>
              {awaitingFirstHistory ? (
                <CircularProgress size={14} />
              ) : latest ? (
                <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatDateTimeWithTimeZone(latest.changedAt)}
                </Box>
              ) : historyError ? (
                t("common.dash")
              ) : (
                t("equipmentSettings.record.incubator.neverChanged")
              )}
            </KeyValueRow>
            <KeyValueRow label={t("equipmentSettings.record.incubator.changedBy")}>
              {latest ? latest.changedByName : t("common.dash")}
            </KeyValueRow>
            <KeyValueRow label={t("equipmentSettings.record.incubator.reason")}>
              {latest ? latest.reason : t("common.dash")}
            </KeyValueRow>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 2 }}>
            {t("equipmentSettings.record.incubator.hint")}
          </Typography>
        </Paper>

        <FromRegisterCard equipment={equipment} showLink={showRegisterLink} />
      </Box>

      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>
          {t("equipmentSettings.record.incubator.recentTitle")}
        </Typography>
        <SetPointHistoryTable
          rows={recent}
          loading={historyLoading}
          error={historyError}
          isPhone={isPhone}
        />
      </Box>
    </Stack>
  );
}

export function SetPointHistoryTable({
  rows,
  loading,
  error,
  isPhone
}: {
  rows: IncubatorSetPointHistory[] | null;
  loading: boolean;
  error: string | null;
  isPhone: boolean;
}) {
  const { t } = useTranslation("masterData");
  if ((loading && rows === null) || (rows === null && !error)) {
    return (
      <Paper variant="outlined" sx={{ p: 3, display: "flex", alignItems: "center", gap: 1.5 }}>
        <CircularProgress size={18} />
        <Typography variant="body2">{t("equipmentSettings.record.incubator.loading")}</Typography>
      </Paper>
    );
  }
  if (error && rows === null) {
    return <Alert severity="error" role="alert">{error}</Alert>;
  }
  const errorBanner = error ? <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>{error}</Alert> : null;
  if (!rows || rows.length === 0) {
    return (
      <>
        {errorBanner}
        <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
          <Typography variant="body2" color="text.secondary">{t("equipmentSettings.record.incubator.empty")}</Typography>
        </Paper>
      </>
    );
  }
  if (isPhone) {
    return (
      <Stack spacing={1.5}>
        {errorBanner}
        {rows.map((h) => (
          <Paper key={h.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
            <Stack spacing={1}>
              <KeyValueRow label={t("equipmentSettings.record.incubator.when")}>
                <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatDateTimeWithTimeZone(h.changedAt)}</Box>
              </KeyValueRow>
              <KeyValueRow label={t("equipmentSettings.record.incubator.beforeAfter")}>
                <Box component="span" sx={{ fontVariantNumeric: "tabular-nums", display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                  {t("equipmentPage.tempValue", { value: h.previousSetPoint })}
                  <DirectionalIcon><ArrowForwardIcon sx={{ fontSize: 14 }} /></DirectionalIcon>
                  <strong>{t("equipmentPage.tempValue", { value: h.newSetPoint })}</strong>
                </Box>
              </KeyValueRow>
              <KeyValueRow label={t("equipmentSettings.record.incubator.reason")}>{h.reason}</KeyValueRow>
              <KeyValueRow label={t("equipmentSettings.record.incubator.changedBy")}>{h.changedByName}</KeyValueRow>
            </Stack>
          </Paper>
        ))}
      </Stack>
    );
  }
  return (
    <>
      {errorBanner}
      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
        <Table size="small">
          <TableHead>
            <TableRow sx={tableHeadSx}>
              <TableCell>{t("equipmentSettings.record.incubator.when")}</TableCell>
              <TableCell>{t("equipmentSettings.record.incubator.beforeAfter")}</TableCell>
              <TableCell>{t("equipmentSettings.record.incubator.reason")}</TableCell>
              <TableCell>{t("equipmentSettings.record.incubator.changedBy")}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((h) => (
              <TableRow key={h.id}>
                <TableCell sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                  {formatDateTimeWithTimeZone(h.changedAt)}
                </TableCell>
                <TableCell sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                  <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                    {t("equipmentPage.tempValue", { value: h.previousSetPoint })}
                    <DirectionalIcon><ArrowForwardIcon sx={{ fontSize: 14 }} /></DirectionalIcon>
                    <strong>{t("equipmentPage.tempValue", { value: h.newSetPoint })}</strong>
                  </Box>
                </TableCell>
                <TableCell>{h.reason}</TableCell>
                <TableCell sx={{ whiteSpace: "nowrap" }}>{h.changedByName}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </>
  );
}

export function ChemistrySettingsSection({
  equipment,
  showRegisterLink = true
}: {
  equipment: ConfiguredEquipmentSummary;
  showRegisterLink?: boolean;
}) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const connText = formatConnectionSettingsDisplay(
    equipment.connectionSettings,
    t("equipmentSettings.record.chemistry.connectionSecretSet"),
    t("equipmentSettings.record.chemistry.connectionNotSet")
  );
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2.5 }}>
      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2 }}>
          {t("equipmentSettings.record.chemistry.title")}
        </Typography>
        <Stack spacing={1.25}>
          <KeyValueRow label={t("equipmentSettings.record.chemistry.instrumentType")}>
            <MetaBadge label={formatEquipmentType(equipment.type, t)} />
          </KeyValueRow>
          <KeyValueRow label={t("equipmentSettings.record.chemistry.dataSystem")}>
            {equipment.cdsSoftware ? (
              formatCdsSoftware(equipment.cdsSoftware, t)
            ) : equipment.requiresDataSystem ? (
              <Box component="span" sx={{ color: theme.custom.status.inconclusive.text, fontWeight: 600 }}>
                {t("equipmentSettings.record.chemistry.dataSystemMissing")}
              </Box>
            ) : (
              t("common.dash")
            )}
          </KeyValueRow>
          <KeyValueRow label={t("equipmentSettings.record.chemistry.firmwareVersion")}>
            {equipment.firmwareVersion ? (
              <>
                {equipment.firmwareVersion}{" "}
                <Box component="span" sx={{ color: "text.secondary", fontSize: 12 }}>
                  {t("equipmentSettings.record.chemistry.fromRegisterNote")}
                </Box>
              </>
            ) : (
              t("common.dash")
            )}
          </KeyValueRow>
          <KeyValueRow label={t("equipmentSettings.record.chemistry.connectionSettings")}>
            {connText}
          </KeyValueRow>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 2 }}>
          {t("equipmentSettings.record.chemistry.cdsHint")}
        </Typography>
      </Paper>

      <FromRegisterCard equipment={equipment} showType={false} showLink={showRegisterLink} />
    </Box>
  );
}

export function OtherMicroSettingsSection({
  equipment,
  showRegisterLink = true
}: {
  equipment: ConfiguredEquipmentSummary;
  showRegisterLink?: boolean;
}) {
  const { t } = useTranslation("masterData");
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 2.5 }}>
      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
          {t("equipmentSettings.record.noExtraTitle")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t("equipmentSettings.record.noExtraDesc")}
        </Typography>
        {equipment.calibrationDueDate && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
            {t("equipmentSettings.record.calibrationDueLabel")}: {formatLabCalendarDate(equipment.calibrationDueDate)}
          </Typography>
        )}
      </Paper>
      <FromRegisterCard equipment={equipment} showLink={showRegisterLink} />
    </Box>
  );
}
