import { Box, Paper, Typography, useTheme } from "@mui/material";
import { useTranslation } from "../../../../../i18n";
import type { EquipmentItem } from "../../../../inventory/equipment/types/equipmentTypes";

export function StorageSummary({ selectedStorageEquipment }: { selectedStorageEquipment: EquipmentItem | undefined }) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  return (
    <>
          {selectedStorageEquipment && (
            <Paper
              variant="outlined"
              sx={{
                mt: 1.5,
                p: 1.5,
                bgcolor: "background.default",
                borderColor: "divider",
                borderRadius: 1
              }}
            >
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: {
                    xs: "1fr",
                    sm: "repeat(2, 1fr)",
                    md: "repeat(4, 1fr)"
                  },
                  gap: 1.5
                }}
              >
                <Box>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", textTransform: "uppercase" }}>
                    {t("cryovials.prepare.storage.heading")}
                  </Typography>
                  <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main }}>
                    {selectedStorageEquipment.instrumentType}, {selectedStorageEquipment.manufacturerName || t("cryovials.prepare.storage.asset")}
                  </Typography>
                </Box>
                <Box>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", textTransform: "uppercase" }}>
                    {t("cryovials.prepare.storage.code")}
                  </Typography>
                  <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary" }}>
                    {selectedStorageEquipment.code}
                  </Typography>
                </Box>
                <Box>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", textTransform: "uppercase" }}>
                    {t("cryovials.prepare.storage.location")}
                  </Typography>
                  <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary" }}>
                    {selectedStorageEquipment.location || "—"}
                  </Typography>
                </Box>
                <Box>
                  <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", textTransform: "uppercase" }}>
                    {t("cryovials.prepare.storage.status")}
                  </Typography>
                  <Typography sx={{ fontSize: 13, fontWeight: 600, color: "success.main" }}>
                    {t("cryovials.prepare.storage.inService")}
                  </Typography>
                </Box>
              </Box>
            </Paper>
          )}
    </>
  );
}
