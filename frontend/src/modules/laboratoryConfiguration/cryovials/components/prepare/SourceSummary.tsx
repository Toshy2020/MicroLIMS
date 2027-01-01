import { Box, Paper, Typography, useTheme } from "@mui/material";
import { useTranslation } from "../../../../../i18n";
import type { MaterialItem } from "../../../../inventory/materials/types/materialTypes";

// What the chosen stock lot says about the organism, shown before the physical check.
export function SourceSummary({ selectedMaterial }: { selectedMaterial: MaterialItem | undefined }) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  return (
    <>
            {selectedMaterial && (
              <Paper
                variant="outlined"
                sx={{
                  mt: 1,
                  p: 1.5,
                  bgcolor: "background.default",
                  borderColor: "divider",
                  borderRadius: 1
                }}
              >
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.primary" }}>
                  {t("cryovials.prepare.organismLabel")}{" "}
                  <span style={{ color: theme.palette.primary.main, fontWeight: 700 }}>
                    {selectedMaterial.organism?.scientificName ?? t("cryovials.prepare.organismNotSet")}
                  </span>
                  {selectedMaterial.organism?.atccNumber ? ` (ATCC ${selectedMaterial.organism.atccNumber.replace(/^ATCC[\s-]*/i, "")})` : ""}
                  {selectedMaterial.referenceOrganismCode
                    ? t("cryovials.prepare.strain", {
                        code: selectedMaterial.referenceOrganismCode,
                        collection: selectedMaterial.cultureCollection,
                        number: selectedMaterial.strainNumber ? ` ${selectedMaterial.strainNumber}` : ""
                      })
                    : ""}
                  {" · "}
                  {t("cryovials.prepare.manufacturer", { name: selectedMaterial.manufacturerName || "—" })}
                </Typography>

                <Box sx={{ mt: 1.25, pt: 1, borderTop: "1px dashed", borderColor: "divider" }}>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", textTransform: "uppercase", letterSpacing: "0.3px", mb: 0.5 }}>
                    {t("cryovials.prepare.referenceHeading")}
                  </Typography>
                  {selectedMaterial.organism?.description ? (
                    <Typography sx={{ fontSize: 12, color: "text.primary", whiteSpace: "pre-wrap", bgcolor: "action.hover", p: 1, borderRadius: 0.5, border: "1px solid", borderColor: "divider" }}>
                      {selectedMaterial.organism.description}
                    </Typography>
                  ) : (
                    <Typography sx={{ fontSize: 12, color: "warning.main", fontStyle: "italic" }}>
                      {t("cryovials.prepare.noReference")}
                    </Typography>
                  )}
                </Box>
              </Paper>
            )}
    </>
  );
}
