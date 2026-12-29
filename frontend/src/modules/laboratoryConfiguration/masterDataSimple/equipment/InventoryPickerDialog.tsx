import { useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from "@mui/material";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { tableHeadSx } from "../../../../theme";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { EquipmentItem } from "../../../inventory/equipment/types/equipmentTypes";
import type { ConfiguredEquipmentSummary } from "../services/EquipmentConfigurationService";

interface InventoryPickerDialogProps {
  open: boolean;
  inventoryList: EquipmentItem[] | null;
  configuredSummary: ConfiguredEquipmentSummary[];
  onRetryInventory?: () => void;
  onClose: () => void;
  onConfigureMicro: (item: EquipmentItem | null) => void;
  onConfigureChemistry: (item: EquipmentItem | null) => void;
  preferChemistry?: boolean;
}

export function InventoryPickerDialog({
  open,
  inventoryList,
  configuredSummary,
  onRetryInventory,
  onClose,
  onConfigureMicro,
  onConfigureChemistry,
  preferChemistry = false
}: InventoryPickerDialogProps) {
  const { t } = useTranslation("masterData");
  const [search, setSearch] = useState("");

  const linkedIds = useMemo(
    () =>
      new Set(
        configuredSummary
          .map((s) => s.equipmentInventoryId)
          .filter((id): id is number => id != null)
      ),
    [configuredSummary]
  );
  const linkedCodes = useMemo(
    () => new Set(configuredSummary.map((s) => s.code.toLowerCase())),
    [configuredSummary]
  );

  const filtered = useMemo(() => {
    if (inventoryList === null) return [];
    const q = search.trim().toLowerCase();
    return inventoryList.filter((inv) => {
      if (!q) return true;
      return [inv.code, inv.instrumentType, inv.manufacturerName, inv.location, inv.serialNumber].some(
        (v) => v?.toLowerCase().includes(q)
      );
    });
  }, [inventoryList, search]);

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      titleSx={{ fontWeight: 700 }}
      title={t("equipmentSettings.picker.title")}
      actions={
        <Stack direction={{ xs: "column-reverse", sm: "row" }} spacing={1} sx={{ width: "100%", justifyContent: "space-between" }}>
          <Button
            variant="outlined"
            onClick={() => onConfigureMicro(null)}
            sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}
          >
            {t("equipmentSettings.picker.withoutRegister")}
          </Button>
          <Button
            onClick={onClose}
            variant="outlined"
            sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}
          >
            {t("common.close")}
          </Button>
        </Stack>
      }
    >
      <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
        {t("equipmentSettings.picker.description")}
      </Typography>
      {inventoryList === null ? (
        <Alert
          severity="error"
          role="alert"
          action={
            onRetryInventory ? (
              <Button color="inherit" size="small" onClick={onRetryInventory} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                {t("equipmentSettings.picker.retry")}
              </Button>
            ) : undefined
          }
        >
          {t("equipmentSettings.picker.loadError")}
        </Alert>
      ) : (
        <>
          <TextField
            size="small"
            fullWidth
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("equipmentSettings.picker.searchPlaceholder")}
            slotProps={{ htmlInput: { "aria-label": t("equipmentSettings.picker.searchPlaceholder") } }}
            sx={{ mb: 2 }}
          />
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow sx={tableHeadSx}>
                  <TableCell>{t("equipmentPage.inventoryDialog.columns.equipmentCode")}</TableCell>
                  <TableCell>{t("equipmentPage.inventoryDialog.columns.instrumentType")}</TableCell>
                  <TableCell>{t("equipmentPage.inventoryDialog.columns.manufacturer")}</TableCell>
                  <TableCell>{t("equipmentPage.inventoryDialog.columns.location")}</TableCell>
                  <TableCell>{t("equipmentPage.inventoryDialog.columns.status")}</TableCell>
                  <TableCell align="right">{t("equipmentPage.inventoryDialog.columns.action")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filtered.map((inv) => {
                  const isLinked =
                    linkedIds.has(inv.id) || (Boolean(inv.code) && linkedCodes.has(inv.code.toLowerCase()));
                  return (
                    <TableRow key={inv.id}>
                      <TableCell sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, whiteSpace: "nowrap" }}>
                        {inv.code}
                      </TableCell>
                      <TableCell>{inv.instrumentType}</TableCell>
                      <TableCell>{inv.manufacturerName || t("common.dash")}</TableCell>
                      <TableCell>{inv.location || t("common.dash")}</TableCell>
                      <TableCell>
                        <StatusBadge
                          status={inv.useStatus ?? inv.status}
                          label={t(`equipment.useStatus.${inv.useStatus ?? inv.status}`, {
                            ns: "inventory",
                            defaultValue: inv.status
                          })}
                        />
                      </TableCell>
                      <TableCell align="right">
                        {isLinked ? (
                          <Button size="small" variant="outlined" disabled sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
                            {t("equipmentPage.inventoryDialog.configured")}
                          </Button>
                        ) : (
                          <Stack direction="row" spacing={0.75} sx={{ justifyContent: "flex-end", flexWrap: "wrap", gap: 0.5 }}>
                            <Button
                              size="small"
                              variant={preferChemistry ? "contained" : "outlined"}
                              onClick={() => onConfigureChemistry(inv)}
                              sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}
                            >
                              {t("equipmentSettings.picker.useChemistryForm")}
                            </Button>
                            <Button
                              size="small"
                              variant={preferChemistry ? "outlined" : "contained"}
                              onClick={() => onConfigureMicro(inv)}
                              sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}
                            >
                              {t("equipmentSettings.picker.useMicroWizard")}
                            </Button>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {filtered.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} align="center" sx={{ py: 3, color: "text.secondary" }}>
                      <Box component="span">{t("equipmentSettings.picker.noUnconfigured")}</Box>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
    </FloatingDialog>
  );
}
