import { useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { tableHeadSx } from "../../../../theme";
import { monospaceFontFamily } from "../../../../theme/palette";
import type {
  AutoclaveProgram,
  ConfiguredEquipmentSummary
} from "../services/EquipmentConfigurationService";
import { FromRegisterCard } from "./EquipmentRecordSections";

type ProgramStatusTab = "all" | "active" | "inactive";

interface AutoclaveProgramsSectionProps {
  equipment: ConfiguredEquipmentSummary;
  programs: AutoclaveProgram[] | null;
  loading: boolean;
  error: string | null;
  canManage: boolean;
  showRegisterLink?: boolean;
  onRetry: () => void;
  onEdit: (program: AutoclaveProgram) => void;
  onHistory: (program: AutoclaveProgram) => void;
  onToggleStatus: (program: AutoclaveProgram) => void;
}

export function AutoclaveProgramsSection({
  equipment,
  programs,
  loading,
  error,
  canManage,
  showRegisterLink = true,
  onRetry,
  onEdit,
  onHistory,
  onToggleStatus
}: AutoclaveProgramsSectionProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [statusTab, setStatusTab] = useState<ProgramStatusTab>("active");

  const counts = useMemo(() => {
    const list = programs ?? [];
    const active = list.filter((p) => p.isActive).length;
    return { all: list.length, active, inactive: list.length - active };
  }, [programs]);

  const filtered = useMemo(() => {
    if (!programs) return [];
    if (statusTab === "active") return programs.filter((p) => p.isActive);
    if (statusTab === "inactive") return programs.filter((p) => !p.isActive);
    return programs;
  }, [programs, statusTab]);

  return (
    <Stack spacing={2.5}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{ justifyContent: "space-between", alignItems: { sm: "center" } }}
      >
        <ToggleButtonGroup
          size="small"
          exclusive
          value={statusTab}
          aria-label={t("equipmentSettings.record.autoclave.status")}
          onChange={(_, next: ProgramStatusTab | null) => {
            if (next) setStatusTab(next);
          }}
          sx={{
            bgcolor: "background.paper",
            "& .MuiToggleButton-root.Mui-selected": { fontWeight: 700, color: "primary.main" }
          }}
        >
          <ToggleButton value="all" sx={{ textTransform: "none", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("equipmentSettings.record.autoclave.tabs.all")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>{counts.all}</Box>
          </ToggleButton>
          <ToggleButton value="active" sx={{ textTransform: "none", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("equipmentSettings.record.autoclave.tabs.active")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>{counts.active}</Box>
          </ToggleButton>
          <ToggleButton value="inactive" sx={{ textTransform: "none", minHeight: { xs: 44, sm: 36 }, px: 1.75 }}>
            {t("equipmentSettings.record.autoclave.tabs.inactive")}{" "}
            <Box component="b" sx={{ marginInlineStart: 0.75, fontVariantNumeric: "tabular-nums" }}>{counts.inactive}</Box>
          </ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="body2" color="text.secondary">
          {t("equipmentSettings.record.autoclave.reasonHint")}
        </Typography>
      </Stack>

      {(loading && programs === null) || (programs === null && !error) ? (
        <Paper variant="outlined" sx={{ p: 3, display: "flex", alignItems: "center", gap: 1.5 }}>
          <CircularProgress size={18} />
          <Typography variant="body2">{t("equipmentSettings.record.autoclave.loading")}</Typography>
        </Paper>
      ) : error && programs === null ? (
        <Alert
          severity="error"
          role="alert"
          action={<Button color="inherit" size="small" onClick={onRetry} sx={{ minHeight: { xs: 44, sm: undefined } }}>{t("equipmentSettings.rulesRetry")}</Button>}
        >
          {error}
        </Alert>
      ) : (
        <>
          {error && (
            <Alert
              severity="error"
              role="alert"
              action={<Button color="inherit" size="small" onClick={onRetry} sx={{ minHeight: { xs: 44, sm: undefined } }}>{t("equipmentSettings.rulesRetry")}</Button>}
            >
              {error}
            </Alert>
          )}
          {filtered.length === 0 ? (
            <Paper variant="outlined" sx={{ p: 3, textAlign: "center" }}>
              <Typography variant="body2" color="text.secondary">
                {(programs?.length ?? 0) === 0
                  ? t("equipmentSettings.record.autoclave.emptyAll")
                  : t("equipmentSettings.record.autoclave.emptyFiltered")}
              </Typography>
            </Paper>
          ) : isPhone ? (
        <Stack spacing={1.5}>
          {filtered.map((p) => (
            <Paper key={p.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
                <StatusBadge status={p.isActive ? "Active" : "Inactive"} label={p.isActive ? t("common.active") : t("common.inactive")} />
                <Typography sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{p.programCode}</Typography>
              </Stack>
              <Typography sx={{ fontWeight: 700, mb: 1 }}>{p.programName}</Typography>
              <Stack spacing={0.5} sx={{ mb: 1.5 }}>
                <Box sx={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 1 }}>
                  <Typography variant="body2" color="text.secondary">{t("equipmentSettings.record.autoclave.loadType")}</Typography>
                  <Typography variant="body2">{p.loadType}</Typography>
                </Box>
                <Box sx={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 1 }}>
                  <Typography variant="body2" color="text.secondary">{t("equipmentSettings.record.autoclave.temperature")}</Typography>
                  <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("equipmentPage.tempValue", { value: p.temperature })}</Typography>
                </Box>
                <Box sx={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 1 }}>
                  <Typography variant="body2" color="text.secondary">{t("equipmentSettings.record.autoclave.cycleTime")}</Typography>
                  <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("equipmentPage.autoclave.minUnit", { value: p.cycleTimeMinutes })}</Typography>
                </Box>
              </Stack>
              <Stack direction="row" spacing={1}>
                {canManage && (
                  <Button variant="outlined" size="small" fullWidth onClick={() => onEdit(p)} sx={{ textTransform: "none", minHeight: 44 }}>
                    {t("equipmentSettings.record.autoclave.edit")}
                  </Button>
                )}
                <Button variant="outlined" size="small" fullWidth onClick={() => onHistory(p)} sx={{ textTransform: "none", minHeight: 44 }}>
                  {t("equipmentSettings.record.autoclave.history")}
                </Button>
                {canManage && (
                  <Button variant="outlined" size="small" fullWidth color={p.isActive ? "error" : "success"} onClick={() => onToggleStatus(p)} sx={{ textTransform: "none", minHeight: 44 }}>
                    {p.isActive ? t("equipmentSettings.record.autoclave.deactivate") : t("equipmentSettings.record.autoclave.activate")}
                  </Button>
                )}
              </Stack>
            </Paper>
          ))}
        </Stack>
      ) : (
        <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={tableHeadSx}>
                <TableCell>{t("equipmentSettings.record.autoclave.status")}</TableCell>
                <TableCell>{t("equipmentSettings.record.autoclave.code")}</TableCell>
                <TableCell>{t("equipmentSettings.record.autoclave.programName")}</TableCell>
                <TableCell>{t("equipmentSettings.record.autoclave.loadType")}</TableCell>
                <TableCell>{t("equipmentSettings.record.autoclave.temperature")}</TableCell>
                <TableCell>{t("equipmentSettings.record.autoclave.cycleTime")}</TableCell>
                <TableCell>{t("equipmentSettings.record.autoclave.actions")}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filtered.map((p) => (
                <TableRow key={p.id}>
                  <TableCell><StatusBadge status={p.isActive ? "Active" : "Inactive"} label={p.isActive ? t("common.active") : t("common.inactive")} /></TableCell>
                  <TableCell sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{p.programCode}</TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>{p.programName}</TableCell>
                  <TableCell>{p.loadType}</TableCell>
                  <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{t("equipmentPage.tempValue", { value: p.temperature })}</TableCell>
                  <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{t("equipmentPage.autoclave.minUnit", { value: p.cycleTimeMinutes })}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.75}>
                      {canManage && (
                        <Button variant="outlined" size="small" onClick={() => onEdit(p)} sx={{ textTransform: "none" }}>
                          {t("equipmentSettings.record.autoclave.edit")}
                        </Button>
                      )}
                      <Button variant="outlined" size="small" onClick={() => onHistory(p)} sx={{ textTransform: "none" }}>
                        {t("equipmentSettings.record.autoclave.history")}
                      </Button>
                      {canManage && (
                        <Button variant="outlined" size="small" color={p.isActive ? "error" : "success"} onClick={() => onToggleStatus(p)} sx={{ textTransform: "none" }}>
                          {p.isActive ? t("equipmentSettings.record.autoclave.deactivate") : t("equipmentSettings.record.autoclave.activate")}
                        </Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
          )}
        </>
      )}

      <FromRegisterCard equipment={equipment} showType={false} showSerial={false} showServiceStatus={false} showLink={showRegisterLink} />
    </Stack>
  );
}
