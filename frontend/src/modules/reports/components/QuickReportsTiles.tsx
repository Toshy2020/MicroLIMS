import { Box, Typography } from "@mui/material";
import { SampleCategory } from "../types/reportingTypes";
import { clickable } from "../../../utils/clickable";
import { useTranslation } from "../../../i18n";

interface Tile {
  key: string;
  category?: SampleCategory;
  type?: "mediaGpt" | "referenceStrains" | "custom";
}

const TILES: Tile[] = [
  { key: "product", category: "FinishedProduct" },
  { key: "rawMaterial", category: "RawMaterial" },
  { key: "water", category: "Water" },
  { key: "environmentalMonitoring", category: "EnvironmentalMonitoring" },
  { key: "afterCleaning", category: "AfterCleaning" },
  { key: "mediaGpt", type: "mediaGpt" },
  { key: "referenceStrains", type: "referenceStrains" },
  { key: "customReport", type: "custom" }
];

interface QuickReportsTilesProps {
  onPreset: (category: SampleCategory) => void;
  onCustomReport: () => void;
  onMediaGptReport?: () => void;
  onReferenceStrainsReport?: () => void;
}

export function QuickReportsTiles({
  onPreset,
  onCustomReport,
  onMediaGptReport,
  onReferenceStrainsReport
}: QuickReportsTilesProps) {
  const { t } = useTranslation("reports");

  const handleClick = (tile: Tile) => {
    if (tile.type === "mediaGpt") {
      onMediaGptReport?.();
    } else if (tile.type === "referenceStrains") {
      onReferenceStrainsReport?.();
    } else if (tile.category) {
      onPreset(tile.category);
    } else {
      onCustomReport();
    }
  };

  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.75 }}>
      <Typography component="span" sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", mr: 0.5, whiteSpace: "nowrap" }}>
        {t("quickReports.title")}
      </Typography>
      {TILES.map((tile) => (
        <Box
          key={tile.key}
          onClick={() => handleClick(tile)}
          sx={{
            px: 1.25, py: 0.5, borderRadius: 1.5, border: "1px solid", borderColor: "divider", textAlign: "center",
            fontSize: 12, fontWeight: 600, color: "primary.main", whiteSpace: "nowrap",
            cursor: "pointer", bgcolor: "transparent",
            "&:hover": { bgcolor: "action.hover" }
          }}
          {...clickable(() => handleClick(tile))}
        >
          {t(`quickReports.${tile.key}`)}
        </Box>
      ))}
    </Box>
  );
}
