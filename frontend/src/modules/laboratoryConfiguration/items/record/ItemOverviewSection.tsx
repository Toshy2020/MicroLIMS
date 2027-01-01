import { Box, ButtonBase, Paper, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import type { ItemPreparationConfiguration } from "../../../testPreparation/services/ItemPreparationConfigurationService";
import type { ItemRecordTab } from "../itemRegisterHelpers";
import type { ItemDocumentDto } from "../services/ItemDocumentService";
import { ItemDocumentType, MaterialDocumentStatus } from "../services/ItemDocumentService";
import type { Item } from "../services/ItemService";

interface ItemOverviewSectionProps {
  item: Item;
  specsCount: number;
  documents: ItemDocumentDto[];
  docsError: boolean;
  prepConfig: ItemPreparationConfiguration | null;
  prepError: boolean;
  onNavigateTab: (tab: ItemRecordTab) => void;
}

export function ItemOverviewSection({
  item,
  specsCount,
  documents,
  docsError,
  prepConfig,
  prepError,
  onNavigateTab
}: ItemOverviewSectionProps) {
  const { t } = useTranslation("labConfig");
  const currentVr = documents.find(
    (d) => d.documentType === ItemDocumentType.VerificationReport && d.status === MaterialDocumentStatus.Current
  );

  const summaryRows: { label: string; value: string; tab: ItemRecordTab; tone?: "error" | "warning" | "primary" }[] = [
    {
      label: t("items.workspace.overview.assignedTestsLabel"),
      value: t("items.workspace.overview.assignedTestsCount", { count: item.assignedTests?.length || 0 }),
      tab: "tests",
      tone: "primary"
    },
    {
      label: t("items.workspace.overview.specificationsLabel"),
      value: t("items.workspace.overview.specificationsCount", { count: specsCount }),
      tab: "specifications",
      tone: "primary"
    },
    {
      label: t("items.workspace.overview.controlledDocsLabel"),
      value: docsError
        ? t("itemsRecord.summaryLoadFailed")
        : t("items.workspace.overview.controlledDocsSummary", {
            sop: item.sopNumber ? t("items.workspace.sopChip", { sopNumber: item.sopNumber }) : t("items.workspace.overview.noSop"),
            vr: currentVr ? t("items.workspace.overview.vrAvailable") : t("items.workspace.overview.noVr")
          }),
      tab: "documents",
      tone: docsError ? "error" : "primary"
    },
    {
      label: t("items.workspace.overview.prepStepsLabel"),
      value: prepError
        ? t("itemsRecord.summaryLoadFailed")
        : prepConfig
          ? t("items.workspace.overview.prepConfigured", {
              status: prepConfig.approvalStatus === "Approved"
                ? t("items.workspace.overview.prepApproved")
                : t("items.workspace.overview.prepPending")
            })
          : t("items.workspace.overview.prepNotConfigured"),
      tab: "preparation",
      tone: prepError ? "error" : prepConfig?.approvalStatus === "PendingReview" ? "warning" : "primary"
    }
  ];

  return (
    <Stack spacing={2}>
      {item.category === "RawMaterial" && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Box
            component="dl"
            sx={{
              m: 0,
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))" },
              columnGap: 3,
              rowGap: 1.5
            }}
          >
            <Box>
              <Typography component="dt" variant="caption" color="text.secondary">
                {t("items.workspace.overview.minSampleQty")}
              </Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                {item.minSampleQuantity != null ? `${item.minSampleQuantity} ${item.minSampleQuantityUnit || ""}`.trim() : "—"}
              </Typography>
            </Box>
            <Box>
              <Typography component="dt" variant="caption" color="text.secondary">
                {t("items.workspace.overview.minRetestQty")}
              </Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                {item.minRetestSampleQuantity != null ? `${item.minRetestSampleQuantity} ${item.minSampleQuantityUnit || ""}`.trim() : "—"}
              </Typography>
            </Box>
          </Box>
        </Paper>
      )}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
          {t("items.workspace.overview.summaryTitle")}
        </Typography>
        <Stack spacing={0.5}>
          {summaryRows.map((row) => (
            <ButtonBase
              key={row.tab}
              onClick={() => onNavigateTab(row.tab)}
              sx={{
                width: "100%",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                px: 1,
                py: 1,
                minHeight: { xs: 44, sm: 36 },
                borderRadius: 1,
                textAlign: "left",
                "&:hover": { bgcolor: "action.hover" }
              }}
            >
              <Typography variant="body2" color="text.secondary">
                {row.label}
              </Typography>
              <Typography
                variant="body2"
                sx={{
                  fontWeight: 600,
                  color: row.tone === "error" ? "error.main" : row.tone === "warning" ? "warning.main" : "primary.main"
                }}
              >
                {row.value}
              </Typography>
            </ButtonBase>
          ))}
        </Stack>
      </Paper>
    </Stack>
  );
}
