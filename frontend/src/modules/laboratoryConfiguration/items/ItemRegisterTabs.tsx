import type { RefObject } from "react";
import { FormControl, MenuItem, Select, Skeleton, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useTranslation } from "../../../i18n";
import type { ItemStatusTab } from "./itemRegisterHelpers";

interface ItemRegisterTabsProps {
  statusTab: ItemStatusTab;
  counts: Record<ItemStatusTab, number>;
  isPhone: boolean;
  loading: boolean;
  hideTabs?: boolean;
  tabsRef: RefObject<HTMLDivElement | null>;
  onStatusChange: (next: ItemStatusTab) => void;
}

export function ItemRegisterTabs({
  statusTab,
  counts,
  isPhone,
  loading,
  hideTabs = false,
  tabsRef,
  onStatusChange
}: ItemRegisterTabsProps) {
  const { t } = useTranslation("labConfig");
  if (hideTabs) return null;

  if (loading) {
    return <Skeleton variant="rounded" width={isPhone ? "100%" : 320} height={isPhone ? 44 : 36} />;
  }

  const options: { value: ItemStatusTab; label: string }[] = [
    { value: "all", label: `${t("itemsRegister.statusTabAll")} ${counts.all}` },
    { value: "active", label: `${t("itemsRegister.statusTabActive")} ${counts.active}` },
    { value: "frozen", label: `${t("itemsRegister.statusTabFrozen")} ${counts.frozen}` }
  ];

  if (isPhone) {
    return (
      <div ref={tabsRef}>
        <FormControl fullWidth size="small">
          <Select<ItemStatusTab>
            value={statusTab}
            onChange={(e) => onStatusChange(e.target.value as ItemStatusTab)}
            inputProps={{ "aria-label": t("itemsRegister.statusTabsAria") }}
            sx={{ minHeight: 44 }}
          >
            {options.map((opt) => (
              <MenuItem key={opt.value} value={opt.value} sx={{ minHeight: 44 }}>
                {opt.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </div>
    );
  }

  return (
    <div ref={tabsRef}>
      <ToggleButtonGroup
        exclusive
        size="small"
        value={statusTab}
        onChange={(_, val: ItemStatusTab | null) => val && onStatusChange(val)}
        aria-label={t("itemsRegister.statusTabsAria")}
      >
        {options.map((opt) => (
          <ToggleButton
            key={opt.value}
            value={opt.value}
            aria-pressed={statusTab === opt.value}
            sx={{ textTransform: "none", fontWeight: 600, px: 1.75, fontVariantNumeric: "tabular-nums" }}
          >
            {opt.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </div>
  );
}
