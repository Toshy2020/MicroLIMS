import { Box, useTheme } from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { StatusBadge, ToneBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import type { ConfiguredEquipmentSummary } from "../services/EquipmentConfigurationService";
import { formatCdsSoftware, normalizeEquipmentTypeValue } from "./equipmentConstants";

const secondLineSx = {
  display: "block",
  fontSize: 12,
  color: "text.secondary",
  fontWeight: 400
} as const;

export function EquipmentStatusCell({ item }: { item: ConfiguredEquipmentSummary }) {
  const { t } = useTranslation("masterData");
  const linkWarning =
    item.isLinkedToRegister === false
      ? t("equipmentSettings.status.NotLinked")
      : item.registerLaboratoryMissing
        ? t("equipmentSettings.status.LabMissing")
        : null;

  const badge = (() => {
    switch (item.readiness) {
      case "OutOfService":
        return (
          <StatusBadge
            status="OutOfService"
            shape="ended"
            label={t("equipment.useStatus.OutOfService", { ns: "inventory" })}
          />
        );
      case "CalibrationOverdue":
        return item.isAutoOutOfService ? (
          <StatusBadge
            status="OutOfService"
            shape="ended"
            label={t("equipmentSettings.status.OutOfServiceAuto")}
          />
        ) : (
          <StatusBadge
            status="CalibrationOverdue"
            label={t("equipment.useStatus.CalibrationOverdue", { ns: "inventory" })}
          />
        );
      case "NeedsSetup":
        return (
          <ToneBadge
            tone="inconclusive"
            shape="warning"
            label={t("equipmentSettings.status.NeedsSetup")}
          />
        );
      case "Retired":
        return (
          <StatusBadge
            status="Retired"
            label={t("equipment.useStatus.Retired", { ns: "inventory" })}
          />
        );
      case "NotLinked":
        return (
          <ToneBadge
            tone="inconclusive"
            shape="warning"
            label={linkWarning ?? t("equipmentSettings.status.NotLinked")}
          />
        );
      case "Ready":
      default:
        if (linkWarning) {
          return <ToneBadge tone="inconclusive" shape="warning" label={linkWarning} />;
        }
        return (
          <StatusBadge
            status="ReadyToUse"
            label={t("equipment.useStatus.ReadyToUse", { ns: "inventory" })}
          />
        );
    }
  })();

  const showSubWarning =
    Boolean(linkWarning) && item.readiness !== "NotLinked" && item.readiness !== "Ready";

  return (
    <Box>
      {badge}
      {showSubWarning && (
        <Box component="span" sx={{ ...secondLineSx, mt: 0.25 }}>
          {linkWarning}
        </Box>
      )}
    </Box>
  );
}

export function EquipmentSettingsCell({ item }: { item: ConfiguredEquipmentSummary }) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const normalizedType = normalizeEquipmentTypeValue(item.type);

  if (item.setupMissing) {
    const label =
      item.setupMissing === "SetPoint"
        ? t("equipmentSettings.settings.missingSetPoint")
        : item.setupMissing === "ActiveProgram"
          ? t("equipmentSettings.settings.missingActiveProgram")
          : t("equipmentSettings.settings.missingDataSystem");
    return (
      <Box
        component="span"
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: 0.5,
          fontSize: 13,
          fontWeight: 600,
          color: theme.custom.status.inconclusive.text
        }}
      >
        <WarningAmberIcon sx={{ fontSize: 15, flexShrink: 0 }} aria-hidden="true" />
        {label}
      </Box>
    );
  }

  if (normalizedType === "Incubator" && item.setPointTemperature != null) {
    return (
      <Box component="span" sx={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
        {t("equipmentSettings.settings.setPoint", { value: item.setPointTemperature })}
      </Box>
    );
  }

  if (normalizedType === "Autoclave") {
    const activeCount = item.activeProgramCount ?? 0;
    return (
      <Box component="span" sx={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
        {t("equipmentSettings.settings.activePrograms", { count: activeCount })}
      </Box>
    );
  }

  if (item.cdsSoftware) {
    return (
      <Box component="span" sx={{ fontSize: 13 }}>
        {t("equipmentSettings.settings.dataSystem", { value: formatCdsSoftware(item.cdsSoftware, t) })}
      </Box>
    );
  }

  if (item.setPointTemperature != null) {
    return (
      <Box component="span" sx={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
        {t("equipmentSettings.settings.setPoint", { value: item.setPointTemperature })}
      </Box>
    );
  }

  return (
    <Box component="span" sx={{ fontSize: 13, color: "text.secondary" }}>
      {t("equipmentSettings.settings.noExtra")}
    </Box>
  );
}

export function EquipmentCalibrationDueCell({ item }: { item: ConfiguredEquipmentSummary }) {
  const { t } = useTranslation("inventory");
  const theme = useTheme();
  if (!item.calibrationDueDate) {
    return (
      <Box component="span" sx={{ color: "text.secondary", fontSize: 13 }}>
        {t("equipment.due.none")}
      </Box>
    );
  }
  const overdueDays = item.calibrationOverdueDays;
  const isOverdue = overdueDays != null && overdueDays > 0;
  return (
    <>
      <Box
        component="span"
        sx={{
          display: "block",
          whiteSpace: "nowrap",
          fontVariantNumeric: "tabular-nums",
          fontWeight: isOverdue ? 600 : 400,
          color: isOverdue ? theme.custom.status.detected.text : "text.primary"
        }}
      >
        {formatLabCalendarDate(item.calibrationDueDate)}
      </Box>
      {isOverdue && (
        <Box
          component="span"
          sx={{
            ...secondLineSx,
            fontWeight: 600,
            whiteSpace: "nowrap",
            color: theme.custom.status.detected.text
          }}
        >
          <span aria-hidden="true">! </span>
          {t("equipment.due.overdueBy", { count: overdueDays })}
        </Box>
      )}
    </>
  );
}
