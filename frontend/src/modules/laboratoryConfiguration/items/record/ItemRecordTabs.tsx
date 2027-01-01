import { Box, FormControl, MenuItem, Select, Tab, Tabs } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import type { ItemRecordTab } from "../itemRegisterHelpers";

interface ItemRecordTabsProps {
  tab: ItemRecordTab;
  isPhone: boolean;
  testsCount: number;
  specsCount: number;
  docsCount: number;
  docsFailed: boolean;
  onChange: (next: ItemRecordTab) => void;
}

export function ItemRecordTabs({
  tab,
  isPhone,
  testsCount,
  specsCount,
  docsCount,
  docsFailed,
  onChange
}: ItemRecordTabsProps) {
  const { t } = useTranslation("labConfig");
  const options: { value: ItemRecordTab; label: string }[] = [
    { value: "overview", label: t("items.workspace.tabs.overview") },
    { value: "tests", label: t("items.workspace.tabs.tests", { count: testsCount }) },
    { value: "specifications", label: t("items.workspace.tabs.specifications", { count: specsCount }) },
    { value: "records", label: t("items.workspace.tabs.records") },
    {
      value: "documents",
      label: docsFailed ? t("items.workspace.tabs.documents", { count: 0 }).replace(/\s*\(\d+\)$/, "") : t("items.workspace.tabs.documents", { count: docsCount })
    },
    { value: "preparation", label: t("items.workspace.tabs.preparation") },
    { value: "audit", label: t("items.workspace.tabs.audit") }
  ];

  if (isPhone) {
    return (
      <FormControl fullWidth size="small">
        <Select<ItemRecordTab>
          value={tab}
          onChange={(e) => onChange(e.target.value as ItemRecordTab)}
          inputProps={{ "aria-label": t("itemsRecord.tabsAria") }}
          sx={{ minHeight: 44 }}
        >
          {options.map((opt) => (
            <MenuItem key={opt.value} value={opt.value} sx={{ minHeight: 44 }}>
              {opt.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    );
  }

  return (
    <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
      <Tabs
        value={tab}
        onChange={(_, next: ItemRecordTab) => onChange(next)}
        aria-label={t("itemsRecord.tabsAria")}
        variant="scrollable"
        scrollButtons="auto"
      >
        {options.map((opt) => (
          <Tab key={opt.value} value={opt.value} label={opt.label} sx={{ textTransform: "none", fontWeight: 600 }} />
        ))}
      </Tabs>
    </Box>
  );
}
