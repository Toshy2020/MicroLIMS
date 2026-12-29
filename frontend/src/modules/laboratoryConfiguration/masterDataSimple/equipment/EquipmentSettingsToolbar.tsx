import type { RefObject } from "react";
import {
  Box,
  FormControl,
  Link,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { useTranslation } from "../../../../i18n";

export type StatusTab = "all" | "needs_setup" | "calibration_overdue" | "out_of_service" | "ready";
export const STATUS_TABS: readonly StatusTab[] = [
  "all",
  "needs_setup",
  "calibration_overdue",
  "out_of_service",
  "ready"
];

interface EquipmentSettingsTabsProps {
  statusTab: StatusTab;
  counts: Record<StatusTab, number>;
  isPhone: boolean;
  loading: boolean;
  hideTabs: boolean;
  tabsRef?: RefObject<HTMLDivElement | null>;
  onChange: (next: StatusTab) => void;
}

export function EquipmentSettingsTabs({
  statusTab,
  counts,
  isPhone,
  loading,
  hideTabs,
  tabsRef,
  onChange
}: EquipmentSettingsTabsProps) {
  const { t } = useTranslation("masterData");
  const tabItems: { value: StatusTab; label: string; count: number }[] = [
    { value: "all", label: t("equipmentSettings.tabs.all"), count: counts.all },
    { value: "needs_setup", label: t("equipmentSettings.tabs.needsSetup"), count: counts.needs_setup },
    { value: "calibration_overdue", label: t("equipmentSettings.tabs.calibrationOverdue"), count: counts.calibration_overdue },
    { value: "out_of_service", label: t("equipmentSettings.tabs.outOfService"), count: counts.out_of_service },
    { value: "ready", label: t("equipmentSettings.tabs.ready"), count: counts.ready }
  ];

  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        {t("equipmentSettings.subtitlePrefix")}{" "}
        <Link component={RouterLink} to="/inventory/equipment" underline="always" sx={{ display: "inline-block", py: { xs: 0.75, sm: 0 } }}>
          {t("equipmentSettings.subtitleLink")}
        </Link>
        {t("equipmentSettings.subtitleSuffix")}
      </Typography>
      {!hideTabs && (
        loading ? (
          <Skeleton variant="rounded" height={38} sx={{ maxWidth: 520 }} />
        ) : isPhone ? (
          <FormControl ref={tabsRef} fullWidth size="small">
            <Select<StatusTab>
              value={statusTab}
              onChange={(e) => onChange(e.target.value as StatusTab)}
              inputProps={{ "aria-label": t("equipmentSettings.statusSelectLabel") }}
              renderValue={(val) => {
                const match = tabItems.find((item) => item.value === val) ?? tabItems[0];
                return t("equipmentSettings.statusSelectValue", { label: match.label, count: match.count });
              }}
              sx={{ minHeight: 44 }}
            >
              {tabItems.map((item) => (
                <MenuItem key={item.value} value={item.value} sx={{ minHeight: 44 }}>
                  {item.label} ({item.count})
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        ) : (
          <Box sx={{ overflowX: "auto", maxWidth: "100%" }}>
            <ToggleButtonGroup
              ref={tabsRef}
              size="small"
              exclusive
              value={statusTab}
              aria-label={t("equipmentSettings.statusFilterAria")}
              onChange={(_, next: StatusTab | null) => {
                if (next) onChange(next);
              }}
              sx={{
                bgcolor: "background.paper",
                "& .MuiToggleButton-root.Mui-selected": { fontWeight: 700, color: "primary.main" }
              }}
            >
              {tabItems.map((item) => (
                <ToggleButton key={item.value} value={item.value} sx={{ textTransform: "none", whiteSpace: "nowrap", px: 1.75 }}>
                  {item.label}{" "}
                  <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>
                    {item.count}
                  </Box>
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        )
      )}
    </Stack>
  );
}
