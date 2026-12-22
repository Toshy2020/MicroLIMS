import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import { Box, Typography, useTheme } from "@mui/material";
import { useTranslation } from "../i18n";
import { Ltr } from "./Ltr";

export interface LabScopeIndicatorProps {
  /** Display name from the server section list (e.g., section.sectionName). */
  laboratoryName: string;
  /** Optional physicochemical area ("fp" | "rmpm"). */
  area?: "fp" | "rmpm";
  /** Optional short code shown inside an isolated LTR span when helpful. */
  code?: string;
}

/**
 * Displays the active laboratory (and, where it applies, physicochemical area)
 * as explicit text using semantic theme tokens — never colour alone.
 */
export function LabScopeIndicator({ laboratoryName, area, code }: LabScopeIndicatorProps) {
  const theme = useTheme();
  const { t } = useTranslation("common");
  const tone = theme.custom?.status?.info;
  const areaText = area ? t(`scope.areas.${area}`) : null;

  return (
    <Box
      role="status"
      aria-live="polite"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 1,
        px: 1.25,
        py: 0.5,
        borderRadius: 1,
        border: "1px solid",
        borderColor: tone?.border ?? "divider",
        bgcolor: tone?.bg ?? "action.hover",
        color: tone?.text ?? "info.main",
        maxWidth: "100%"
      }}
    >
      <ScienceOutlinedIcon fontSize="small" aria-hidden="true" sx={{ flexShrink: 0 }} />
      <Typography component="span" variant="body2" sx={{ fontWeight: 600, color: "inherit", overflowWrap: "anywhere" }}>
        {t("scope.laboratoryLabel", { name: laboratoryName })}
        {code ? (
          <>
            {" "}
            <Typography component="span" variant="caption" sx={{ color: "inherit", opacity: 0.85 }}>
              (<Ltr>{code}</Ltr>)
            </Typography>
          </>
        ) : null}
      </Typography>
      {areaText ? (
        <Typography component="span" variant="body2" sx={{ fontWeight: 600, color: "inherit", overflowWrap: "anywhere" }}>
          <Box component="span" aria-hidden="true" sx={{ mr: 0.75 }}>·</Box>
          {t("scope.areaLabel", { area: "" }).trimEnd()}{" "}
          <Ltr>{areaText}</Ltr>
        </Typography>
      ) : null}
    </Box>
  );
}
