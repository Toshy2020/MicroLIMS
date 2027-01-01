import type { ReactNode } from "react";
import { Box, Chip, Stack, Typography } from "@mui/material";
import type { RegisterColumn } from "../../../../components/lab";
import { MetaBadge, StatusBadge } from "../../../../components/StatusBadge";
import type { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { MaterialMasterCategory, MaterialMasterEntry } from "../services/MaterialMasterService";

interface Options {
  t: ReturnType<typeof useTranslation>["t"];
  categoryLabel: (category: MaterialMasterCategory) => string;
  resolveSectionDisplay: (sectionId: number, sectionName?: string) => string;
  showMaterialCategory: boolean;
}

// Status first, then code, then name; the phone card keeps the same order.
export function materialTable({ t, categoryLabel, resolveSectionDisplay, showMaterialCategory }: Options) {
  const allColumns: RegisterColumn<MaterialMasterEntry>[] = [
    {
      key: "isActive",
      label: t("materialMaster.columns.status"),
      sortable: true,
      sortValue: (entry) => (entry.isActive ? 0 : 1),
      render: (entry) => <StatusBadge status={entry.isActive ? "Active" : "Inactive"} label={entry.isActive ? t("common.active") : t("common.inactive")} />
    },
    {
      key: "code",
      label: t("materialMaster.columns.code"),
      sortable: true,
      nowrap: true,
      render: (entry) => (
        <Typography component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 600, fontSize: "0.875rem" }}>{entry.code}</Typography>
      )
    },
    {
      key: "name",
      label: t("materialMaster.columns.name"),
      sortable: true,
      render: (entry) => (
        <>
          <div>{entry.name}</div>
          {entry.category === "Indicator" && (entry.colourChange || entry.transitionRangeFrom != null || entry.indicatorUse) && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {[
                entry.transitionRangeFrom != null || entry.transitionRangeTo != null
                  ? t("materialMaster.phRange", { from: entry.transitionRangeFrom ?? "?", to: entry.transitionRangeTo ?? "?" })
                  : null,
                entry.colourChange,
                entry.indicatorUse
              ].filter(Boolean).join(" · ")}
            </Typography>
          )}
        </>
      )
    },
    { key: "category", label: t("materialMaster.columns.category"), sortable: true, render: (entry) => <MetaBadge label={categoryLabel(entry.category)} /> },
    {
      key: "materialCategory",
      label: t("materialMaster.columns.materialCategory"),
      sortable: true,
      sortValue: (entry) => entry.materialCategoryName ?? "",
      render: (entry) => entry.materialCategoryName || <Typography variant="body2" color="text.secondary">{t("common.dash")}</Typography>
    },
    {
      key: "grade",
      label: t("materialMaster.columns.grade"),
      sortable: true,
      render: (entry) => entry.grade || <Typography variant="body2" color="text.secondary">{t("common.dash")}</Typography>
    },
    {
      key: "source",
      label: t("materialMaster.columns.source"),
      sortable: true,
      render: (entry) => entry.source || <Typography variant="body2" color="text.secondary">{t("common.dash")}</Typography>
    },
    {
      key: "baseUnit",
      label: t("materialMaster.columns.baseUnit"),
      sortable: true,
      render: (entry) => <Chip label={entry.baseUnit} size="small" variant="outlined" sx={{ fontSize: 12 }} />
    },
    {
      key: "section",
      label: t("materialMaster.columns.ownerLab"),
      sortable: true,
      sortValue: (entry) => resolveSectionDisplay(entry.sectionId, entry.sectionName),
      render: (entry) => (
        <Chip label={resolveSectionDisplay(entry.sectionId, entry.sectionName)} size="small" variant="outlined" sx={{ fontSize: 12 }} />
      )
    }
  ];

  const tableColumns = showMaterialCategory ? allColumns : allColumns.filter((c) => c.key !== "materialCategory");

  const renderPhoneCard = (entry: MaterialMasterEntry, menuButton: ReactNode) => (
            <Stack spacing={1}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
                <StatusBadge status={entry.isActive ? "Active" : "Inactive"} label={entry.isActive ? t("common.active") : t("common.inactive")} />
                {menuButton}
              </Box>
              <Typography sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{entry.code}</Typography>
              <Typography sx={{ fontSize: 14, fontWeight: 700, overflowWrap: "anywhere" }}>{entry.name}</Typography>
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
                <MetaBadge label={categoryLabel(entry.category)} />
                <Typography variant="caption" color="text.secondary">
                  {[entry.materialCategoryName, entry.grade, entry.source, entry.baseUnit, resolveSectionDisplay(entry.sectionId, entry.sectionName)]
                    .filter(Boolean)
                    .join(" · ")}
                </Typography>
              </Box>
            </Stack>
          );

  return { tableColumns, renderPhoneCard };
}
