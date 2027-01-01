import {
  Box, Button, IconButton, MenuItem, Select, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, useTheme
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import AddIcon from "@mui/icons-material/Add";
import { useTranslation } from "../../../../../i18n";
import { DateField } from "../../../../../components/DateField";
import { tableHeadSx } from "../../../../../theme";
import type { PanelRow } from "../../types/cryovialTypes";
import type { IncubatorOption, ReleasedMediaOption } from "./usePrepareLists";

interface Props {
  panel: PanelRow[];
  releasedMedia: ReleasedMediaOption[];
  incubators: IncubatorOption[];
  updateRow: (i: number, k: keyof PanelRow, v: string) => void;
  addRow: () => void;
  removeRow: (i: number) => void;
}

export function PanelSection({ panel, releasedMedia, incubators, updateRow, addRow, removeRow }: Props) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  return (
    <>
        {/* SECTION 2: Identity Confirmation Panel */}
        <Box>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main, textTransform: "uppercase", letterSpacing: "0.5px" }}>
              {t("cryovials.prepare.section2")}
            </Typography>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
              {t("cryovials.prepare.mandatory")}
            </Typography>
          </Box>

          <TableContainer>
            <Table size="small" sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden" }}>
              <TableHead sx={tableHeadSx}>
                <TableRow>
                  <TableCell sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{t("cryovials.prepare.columns.media")}</TableCell>
                  <TableCell sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{t("cryovials.prepare.columns.incubator")}</TableCell>
                  <TableCell sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{t("cryovials.prepare.columns.start")}</TableCell>
                  <TableCell sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{t("cryovials.prepare.columns.end")}</TableCell>
                  <TableCell sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{t("cryovials.prepare.columns.observation")}</TableCell>
                  <TableCell sx={{ width: 40 }}></TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {panel.map((row, i) => (
                  <TableRow key={i}>
                    <TableCell sx={{ py: 1 }}>
                      <Select
                        size="small"
                        fullWidth
                        displayEmpty
                        value={row.mediaId}
                        onChange={(e) => updateRow(i, "mediaId", e.target.value)}
                        inputProps={{ "aria-label": t("cryovials.prepare.mediaAria") }}
                      >
                        <MenuItem value="">
                          <em>{t("cryovials.prepare.selectMedia")}</em>
                        </MenuItem>
                        {releasedMedia.map((m) => (
                          <MenuItem key={m.id} value={m.id}>
                            {m.lotNumber} ({m.material?.materialName || m.mediaType?.class || t("cryovials.prepare.mediaFallback")})
                          </MenuItem>
                        ))}
                      </Select>
                    </TableCell>
                    <TableCell sx={{ py: 1 }}>
                      <Select
                        size="small"
                        fullWidth
                        displayEmpty
                        value={row.incubatorEquipmentId}
                        onChange={(e) => updateRow(i, "incubatorEquipmentId", e.target.value)}
                        inputProps={{ "aria-label": t("cryovials.prepare.incubatorAria") }}
                      >
                        <MenuItem value="">
                          <em>{t("cryovials.prepare.selectIncubator")}</em>
                        </MenuItem>
                        {incubators.map((i2) => (
                          <MenuItem key={i2.id} value={i2.id}>
                            {i2.name} ({i2.code})
                          </MenuItem>
                        ))}
                      </Select>
                    </TableCell>
                    <TableCell sx={{ py: 1 }}>
                      <DateField
                        value={row.incubationStart}
                        onChange={(v) => updateRow(i, "incubationStart", v)}
                        fullWidth
                        ariaLabel={t("cryovials.prepare.startAria", { row: i + 1 })}
                      />
                    </TableCell>
                    <TableCell sx={{ py: 1 }}>
                      <DateField
                        value={row.incubationEnd}
                        onChange={(v) => updateRow(i, "incubationEnd", v)}
                        fullWidth
                        ariaLabel={t("cryovials.prepare.endAria", { row: i + 1 })}
                      />
                    </TableCell>
                    <TableCell sx={{ py: 1 }}>
                      <TextField
                        size="small"
                        placeholder={t("cryovials.prepare.observationPlaceholder")}
                        value={row.observationText}
                        onChange={(e) => updateRow(i, "observationText", e.target.value)}
                        fullWidth
                        slotProps={{ htmlInput: { "aria-label": t("cryovials.prepare.observationAria", { row: i + 1 }) } }}
                      />
                    </TableCell>
                    <TableCell sx={{ py: 1 }}>
                      <IconButton aria-label={t("cryovials.prepare.removeRow", { row: i + 1 })}
                        size="small"
                        onClick={() => removeRow(i)}
                        disabled={panel.length <= 1}
                        sx={{ color: panel.length <= 1 ? "text.disabled" : "error.main", minWidth: { xs: 44, sm: undefined }, minHeight: { xs: 44, sm: undefined } }}
                      >
                        <CloseIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          <Button
            size="small"
            onClick={addRow}
            startIcon={<AddIcon fontSize="small" />}
            sx={{ mt: 1.5, color: theme.palette.primary.main }}
          >
            {t("cryovials.prepare.addRow")}
          </Button>
        </Box>
    </>
  );
}
