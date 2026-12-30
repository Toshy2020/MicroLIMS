import type { PendingBatchColumn } from "../../../../components/entry/PendingBatchList";
import type { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { PendingMaterialMasterEntry } from "../materialMasterPaste";

export const getPendingColumnByKey = (
  t: ReturnType<typeof useTranslation>["t"]
): Record<string, PendingBatchColumn<PendingMaterialMasterEntry>> => ({
  code: {
    key: "code",
    label: t("materialMasterPaste.columns.code"),
    sx: { fontFamily: monospaceFontFamily, fontWeight: 600 },
    render: (r) => r.code
  },
  category: { key: "category", label: t("materialMasterPaste.columns.category"), render: (r) => r.categoryLabel },
  materialCategory: {
    key: "materialCategory",
    label: t("materialMasterPaste.columns.materialCategory"),
    render: (r) => r.materialCategoryName || t("common.dash")
  },
  name: { key: "name", label: t("materialMasterPaste.columns.name"), render: (r) => r.name },
  baseUnit: { key: "baseUnit", label: t("materialMasterPaste.columns.baseUnit"), render: (r) => r.baseUnit },
  grade: { key: "grade", label: t("materialMasterPaste.columns.grade"), render: (r) => r.grade || t("common.dash") },
  source: { key: "source", label: t("materialMasterPaste.columns.source"), render: (r) => r.source || t("common.dash") },
  section: { key: "section", label: t("materialMasterPaste.columns.section"), render: (r) => r.sectionName || t("common.dash") },
  workingConcentration: {
    key: "workingConcentration",
    label: t("materialMasterPaste.columns.workingConcentration"),
    render: (r) => r.workingConcentration || t("common.dash")
  },
  solvent: { key: "solvent", label: t("materialMasterPaste.columns.solvent"), render: (r) => r.solvent || t("common.dash") },
  transitionRangeFrom: {
    key: "transitionRangeFrom",
    label: t("materialMasterPaste.columns.transitionRangeFrom"),
    sx: { fontVariantNumeric: "tabular-nums" },
    render: (r) => (r.transitionRangeFrom !== null ? String(r.transitionRangeFrom) : t("common.dash"))
  },
  transitionRangeTo: {
    key: "transitionRangeTo",
    label: t("materialMasterPaste.columns.transitionRangeTo"),
    sx: { fontVariantNumeric: "tabular-nums" },
    render: (r) => (r.transitionRangeTo !== null ? String(r.transitionRangeTo) : t("common.dash"))
  },
  colourChange: { key: "colourChange", label: t("materialMasterPaste.columns.colourChange"), render: (r) => r.colourChange || t("common.dash") },
  indicatorUse: { key: "indicatorUse", label: t("materialMasterPaste.columns.indicatorUse"), render: (r) => r.indicatorUse || t("common.dash") }
});

