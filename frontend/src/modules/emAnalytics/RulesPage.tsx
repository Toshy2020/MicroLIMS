import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import HistoryIcon from "@mui/icons-material/History";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { EmptyState } from "../../components/lab/EmptyState";
import { useTranslation } from "../../i18n";
import {
  emAnalyticsService,
  type EmControlChartOverrides,
  type EmGradeDto,
  type EmIdentityLevel,
  type EmRuleDto,
  type EmRuleVersionDto,
  type EmTargetsDto,
  type EmTrendPeriod,
  type EmTrendRuleParameters,
  type EmTrendRuleType,
  type LimitMethod,
  type LimitRounding
} from "../../services/emAnalyticsService";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { EM_TEST_TYPES } from "../laboratoryConfiguration/environmentalMonitoring/emConfigTypes";
import { SeasonsCard } from "./SeasonsCard";

const ALL_RULE_TYPES: EmTrendRuleType[] = [
  "ConsecutiveAlert",
  "CountInWindow",
  "RecoveryRate",
  "RepeatOrganism",
  "ControlChart"
];

const CONTROL_CHART_RULE_IDS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

interface RuleFormState {
  type: EmTrendRuleType | "";
  sectionId: number | "";
  gradeId: number | "";
  roomId: number | "";
  testType: string;
  isActive: boolean;
  effectiveFrom: string;
  n: string;
  x: string;
  windowKind: "samples" | "days";
  windowSamples: string;
  windowDays: string;
  maxPercent: string;
  recoveryPeriod: EmTrendPeriod | "";
  k: string;
  repeatDays: string;
  repeatLevel: EmIdentityLevel | "";
  chartRules: number[];
  showChartOverrides: boolean;
  chartMethod: LimitMethod | "";
  alertK: string;
  actionK: string;
  alertPercentile: string;
  actionPercentile: string;
  movingRangeLength: string;
  rounding: LimitRounding | "";
  minimumPoints: string;
  excludeOutOfSpec: "" | "true" | "false";
}

function formatExcludeOutOfSpec(value?: boolean | null): "" | "true" | "false" {
  if (value === true) return "true";
  if (value === false) return "false";
  return "";
}

function emptyRuleForm(): RuleFormState {
  return {
    type: "",
    sectionId: "",
    gradeId: "",
    roomId: "",
    testType: "",
    isActive: false,
    effectiveFrom: "",
    n: "",
    x: "",
    windowKind: "samples",
    windowSamples: "",
    windowDays: "",
    maxPercent: "",
    recoveryPeriod: "",
    k: "",
    repeatDays: "",
    repeatLevel: "",
    chartRules: [],
    showChartOverrides: false,
    chartMethod: "",
    alertK: "",
    actionK: "",
    alertPercentile: "",
    actionPercentile: "",
    movingRangeLength: "",
    rounding: "",
    minimumPoints: "",
    excludeOutOfSpec: ""
  };
}

function buildParameters(type: EmTrendRuleType, form: RuleFormState): EmTrendRuleParameters | null {
  if (type === "ConsecutiveAlert") {
    const n = Number(form.n);
    if (!Number.isInteger(n) || n < 1) return null;
    return { n };
  }
  if (type === "CountInWindow") {
    const x = Number(form.x);
    if (!Number.isInteger(x) || x < 1) return null;
    if (form.windowKind === "samples") {
      const ws = Number(form.windowSamples);
      if (!Number.isInteger(ws) || ws < x) return null;
      return { x, windowSamples: ws, windowDays: null };
    }
    const wd = Number(form.windowDays);
    if (!Number.isInteger(wd) || wd < 1) return null;
    return { x, windowSamples: null, windowDays: wd };
  }
  if (type === "RecoveryRate") {
    const maxPercent = Number(form.maxPercent);
    if (Number.isNaN(maxPercent) || maxPercent <= 0 || maxPercent > 100 || !form.recoveryPeriod) return null;
    return { maxPercent, period: form.recoveryPeriod };
  }
  if (type === "RepeatOrganism") {
    const k = Number(form.k);
    const days = Number(form.repeatDays);
    if (!Number.isInteger(k) || k < 2 || !Number.isInteger(days) || days < 1 || !form.repeatLevel) return null;
    return { k, days, level: form.repeatLevel };
  }
  if (type === "ControlChart") {
    if (form.chartRules.length === 0) return null;
    const settings: EmControlChartOverrides = {};
    if (form.chartMethod) settings.method = form.chartMethod;
    if (form.alertK !== "") settings.alertK = Number(form.alertK);
    if (form.actionK !== "") settings.actionK = Number(form.actionK);
    if (form.alertPercentile !== "") settings.alertPercentile = Number(form.alertPercentile);
    if (form.actionPercentile !== "") settings.actionPercentile = Number(form.actionPercentile);
    if (form.movingRangeLength !== "") settings.movingRangeLength = Number(form.movingRangeLength);
    if (form.rounding) settings.rounding = form.rounding;
    if (form.minimumPoints !== "") settings.minimumPoints = Number(form.minimumPoints);
    if (form.excludeOutOfSpec === "true") settings.excludeOutOfSpec = true;
    else if (form.excludeOutOfSpec === "false") settings.excludeOutOfSpec = false;
    return {
      rules: [...form.chartRules].sort((a, b) => a - b),
      ...(Object.keys(settings).length > 0 ? { settings } : {})
    };
  }
  return null;
}

export function RulesPage({ showSeasons = true }: { showSeasons?: boolean }) {
  const { t } = useTranslation("emAnalytics");
  const [rules, setRules] = useState<EmRuleDto[]>([]);
  const [grades, setGrades] = useState<EmGradeDto[]>([]);
  const [targets, setTargets] = useState<EmTargetsDto>({ rooms: [], waterPoints: [], sections: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [dialogMode, setDialogMode] = useState<{ kind: "create" } | { kind: "version"; rule: EmRuleDto } | null>(null);
  const [form, setForm] = useState<RuleFormState>(emptyRuleForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [pendingRetire, setPendingRetire] = useState<EmRuleDto | null>(null);
  const [historyRule, setHistoryRule] = useState<EmRuleDto | null>(null);
  const [historyVersions, setHistoryVersions] = useState<EmRuleVersionDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      emAnalyticsService.listRules(1, 100, controller.signal),
      emAnalyticsService.listGrades(1, 100, controller.signal),
      emAnalyticsService.getTargets(controller.signal)
    ])
      .then(([ruleList, gradeList, targetData]) => {
        if (controller.signal.aborted) return;
        setRules(ruleList);
        setGrades(gradeList);
        setTargets(targetData);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(e, t("rules.loadError")));
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick, t]);

  useEffect(() => {
    if (!historyRule) {
      setHistoryVersions([]);
      setHistoryError(null);
      return;
    }
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(null);
    emAnalyticsService
      .listRuleVersions(historyRule.id, 1, 100, controller.signal)
      .then((versions) => {
        if (controller.signal.aborted) return;
        setHistoryVersions(versions);
        setHistoryLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setHistoryError(getErrorMessage(e, t("rules.historyLoadError")));
        setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [historyRule, t]);

  const sectionName = useCallback(
    (id: number) => targets.sections.find((s) => s.id === id)?.name ?? `#${id}`,
    [targets.sections]
  );
  const gradeName = useCallback(
    (id: number) => grades.find((g) => g.id === id)?.name ?? `#${id}`,
    [grades]
  );
  const roomName = useCallback(
    (id: number | null) =>
      id == null ? t("rules.allRooms") : targets.rooms.find((r) => r.id === id)?.name ?? `#${id}`,
    [targets.rooms, t]
  );

  const openCreate = () => {
    setForm(emptyRuleForm());
    setFormError(null);
    setDialogMode({ kind: "create" });
  };

  const openNewVersion = (rule: EmRuleDto) => {
    setForm({
      ...emptyRuleForm(),
      type: rule.type,
      sectionId: rule.sectionId,
      gradeId: rule.gradeId,
      roomId: rule.roomId ?? "",
      testType: rule.testType ?? "",
      excludeOutOfSpec: formatExcludeOutOfSpec(undefined)
    });
    setFormError(null);
    setDialogMode({ kind: "version", rule });
  };

  const handleToggleActive = async (rule: EmRuleDto) => {
    setBusy(true);
    setError(null);
    try {
      await emAnalyticsService.editRule(rule.id, { isActive: !rule.isActive, newVersion: null }, rule.version);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("rules.saveError")));
    } finally {
      setBusy(false);
    }
  };

  const handleRetire = async () => {
    if (!pendingRetire) return;
    setBusy(true);
    setError(null);
    try {
      await emAnalyticsService.retireRule(pendingRetire.id, pendingRetire.version);
      setPendingRetire(null);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setError(getErrorMessage(e, t("rules.retireError")));
      setPendingRetire(null);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitDialog = async () => {
    if (!dialogMode) return;
    const ruleType = dialogMode.kind === "create" ? form.type : dialogMode.rule.type;
    if (!ruleType || !form.effectiveFrom) {
      setFormError(t("rules.requiredFields"));
      return;
    }
    if (dialogMode.kind === "create" && (form.sectionId === "" || form.gradeId === "")) {
      setFormError(t("rules.requiredFields"));
      return;
    }
    const parameters = buildParameters(ruleType, form);
    if (!parameters) {
      setFormError(t("rules.invalidParameters"));
      return;
    }

    setBusy(true);
    setFormError(null);
    try {
      if (dialogMode.kind === "create") {
        await emAnalyticsService.createRule({
          type: ruleType,
          sectionId: Number(form.sectionId),
          gradeId: Number(form.gradeId),
          roomId: form.roomId === "" ? null : Number(form.roomId),
          testType: form.testType || null,
          isActive: form.isActive,
          initialVersion: { effectiveFrom: form.effectiveFrom, parameters }
        });
      } else {
        await emAnalyticsService.editRule(
          dialogMode.rule.id,
          { isActive: null, newVersion: { effectiveFrom: form.effectiveFrom, parameters } },
          dialogMode.rule.version
        );
      }
      setDialogMode(null);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setFormError(getErrorMessage(e, t("rules.saveError")));
    } finally {
      setBusy(false);
    }
  };

  const filteredRooms = targets.rooms.filter(
    (r) =>
      (form.sectionId === "" || r.sectionIds.includes(Number(form.sectionId))) &&
      (form.gradeId === "" || r.gradeId === Number(form.gradeId))
  );

  const activeRuleType = dialogMode?.kind === "version" ? dialogMode.rule.type : form.type;

  return (
    <Stack spacing={3}>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={1}
            sx={{ alignItems: { sm: "center" }, justifyContent: "space-between" }}
          >
            <Box>
              <Typography variant="h6" component="h2">
                {t("rules.title")}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t("rules.noneActiveByDefaultHint")}
              </Typography>
            </Box>
            <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
              {t("rules.add")}
            </Button>
          </Stack>

          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
            <Typography variant="caption" color="text.secondary">
              {t("rules.offeredTypesLabel")}
            </Typography>
            {ALL_RULE_TYPES.map((rt) => (
              <Chip key={rt} size="small" variant="outlined" label={t(`rules.types.${rt}`)} />
            ))}
          </Stack>

          {error && <Alert severity="error">{error}</Alert>}

          {!loading && rules.length === 0 ? (
            <EmptyState title={t("rules.empty")} />
          ) : (
            <Table size="small" aria-label={t("rules.title")}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("rules.columns.type")}</TableCell>
                  <TableCell>{t("rules.columns.section")}</TableCell>
                  <TableCell>{t("rules.columns.grade")}</TableCell>
                  <TableCell>{t("rules.columns.room")}</TableCell>
                  <TableCell>{t("rules.columns.testType")}</TableCell>
                  <TableCell>{t("rules.columns.version")}</TableCell>
                  <TableCell>{t("rules.columns.active")}</TableCell>
                  <TableCell align="right">{t("common.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rules.map((rule) => (
                  <TableRow key={rule.id} hover>
                    <TableCell>{t(`rules.types.${rule.type}`)}</TableCell>
                    <TableCell>{sectionName(rule.sectionId)}</TableCell>
                    <TableCell>{gradeName(rule.gradeId)}</TableCell>
                    <TableCell>{roomName(rule.roomId)}</TableCell>
                    <TableCell>
                      {rule.testType
                        ? t(`testTypes.${rule.testType}`, { defaultValue: rule.testType })
                        : t("rules.allTestTypes")}
                    </TableCell>
                    <TableCell>{t("rules.versionBadge", { version: rule.latestVersionNo })}</TableCell>
                    <TableCell>
                      <Switch
                        size="small"
                        checked={rule.isActive}
                        disabled={busy}
                        slotProps={{ input: { "aria-label": t("rules.toggleActiveAria", { type: t(`rules.types.${rule.type}`) }) } }}
                        onChange={() => handleToggleActive(rule)}
                      />
                    </TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
                        <Button size="small" onClick={() => openNewVersion(rule)}>
                          {t("rules.newVersion")}
                        </Button>
                        <Button
                          size="small"
                          startIcon={<HistoryIcon fontSize="small" />}
                          onClick={() => setHistoryRule(rule)}
                        >
                          {t("rules.history")}
                        </Button>
                        <Button
                          size="small"
                          color="error"
                          disabled={!rule.isActive || busy}
                          onClick={() => setPendingRetire(rule)}
                        >
                          {t("rules.retire")}
                        </Button>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Paper>

      {showSeasons && <SeasonsCard sections={targets.sections} />}

      <Dialog open={dialogMode != null} onClose={() => setDialogMode(null)} fullWidth maxWidth="sm">
        <DialogTitle>
          {dialogMode?.kind === "version" ? t("rules.newVersionTitle") : t("rules.add")}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            {formError && <Alert severity="error">{formError}</Alert>}

            {dialogMode?.kind === "create" && (
              <>
                <TextField
                  select
                  size="small"
                  required
                  label={t("rules.columns.type")}
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value as EmTrendRuleType })}
                >
                  {ALL_RULE_TYPES.map((rt) => (
                    <MenuItem key={rt} value={rt}>
                      {t(`rules.types.${rt}`)}
                    </MenuItem>
                  ))}
                </TextField>

                <TextField
                  select
                  size="small"
                  required
                  label={t("rules.columns.section")}
                  value={form.sectionId}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      sectionId: e.target.value === "" ? "" : Number(e.target.value),
                      roomId: ""
                    })
                  }
                >
                  {targets.sections.map((s) => (
                    <MenuItem key={s.id} value={s.id}>
                      {s.name}
                    </MenuItem>
                  ))}
                </TextField>

                <TextField
                  select
                  size="small"
                  required
                  label={t("rules.columns.grade")}
                  value={form.gradeId}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      gradeId: e.target.value === "" ? "" : Number(e.target.value),
                      roomId: ""
                    })
                  }
                >
                  {grades
                    .filter((g) => g.isActive)
                    .map((g) => (
                      <MenuItem key={g.id} value={g.id}>
                        {g.name}
                      </MenuItem>
                    ))}
                </TextField>

                <TextField
                  select
                  size="small"
                  label={t("rules.roomOptional")}
                  value={form.roomId}
                  onChange={(e) =>
                    setForm({ ...form, roomId: e.target.value === "" ? "" : Number(e.target.value) })
                  }
                >
                  <MenuItem value="">{t("rules.allRooms")}</MenuItem>
                  {filteredRooms.map((r) => (
                    <MenuItem key={r.id} value={r.id}>
                      {r.name}
                    </MenuItem>
                  ))}
                </TextField>

                <TextField
                  select
                  size="small"
                  label={t("rules.testTypeOptional")}
                  value={form.testType}
                  onChange={(e) => setForm({ ...form, testType: e.target.value })}
                >
                  <MenuItem value="">{t("rules.allTestTypes")}</MenuItem>
                  {EM_TEST_TYPES.map((tt) => (
                    <MenuItem key={tt.value} value={tt.value}>
                      {t(`testTypes.${tt.value}`, { defaultValue: tt.label })}
                    </MenuItem>
                  ))}
                </TextField>

                <FormControlLabel
                  control={
                    <Switch
                      checked={form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    />
                  }
                  label={t("rules.columns.active")}
                />
              </>
            )}

            <TextField
              size="small"
              type="date"
              required
              label={t("rules.effectiveFrom")}
              slotProps={{ inputLabel: { shrink: true } }}
              value={form.effectiveFrom}
              onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })}
            />

            {activeRuleType === "ConsecutiveAlert" && (
              <TextField
                size="small"
                type="number"
                required
                label={t("rules.params.consecutiveN")}
                slotProps={{ htmlInput: { min: 1 } }}
                value={form.n}
                onChange={(e) => setForm({ ...form, n: e.target.value })}
              />
            )}

            {activeRuleType === "CountInWindow" && (
              <Stack spacing={1.5}>
                <TextField
                  size="small"
                  type="number"
                  required
                  label={t("rules.params.countX")}
                  slotProps={{ htmlInput: { min: 1 } }}
                  value={form.x}
                  onChange={(e) => setForm({ ...form, x: e.target.value })}
                />
                <RadioGroup
                  row
                  value={form.windowKind}
                  onChange={(e) => setForm({ ...form, windowKind: e.target.value as "samples" | "days" })}
                >
                  <FormControlLabel
                    value="samples"
                    control={<Radio size="small" />}
                    label={t("rules.params.bySamples")}
                  />
                  <FormControlLabel
                    value="days"
                    control={<Radio size="small" />}
                    label={t("rules.params.byDays")}
                  />
                </RadioGroup>
                {form.windowKind === "samples" ? (
                  <TextField
                    size="small"
                    type="number"
                    required
                    label={t("rules.params.windowSamples")}
                    slotProps={{ htmlInput: { min: 1 } }}
                    value={form.windowSamples}
                    onChange={(e) => setForm({ ...form, windowSamples: e.target.value })}
                  />
                ) : (
                  <TextField
                    size="small"
                    type="number"
                    required
                    label={t("rules.params.windowDays")}
                    slotProps={{ htmlInput: { min: 1 } }}
                    value={form.windowDays}
                    onChange={(e) => setForm({ ...form, windowDays: e.target.value })}
                  />
                )}
              </Stack>
            )}

            {activeRuleType === "RecoveryRate" && (
              <Stack direction="row" spacing={1.5}>
                <TextField
                  fullWidth
                  size="small"
                  type="number"
                  required
                  label={t("rules.params.maxPercent")}
                  slotProps={{ htmlInput: { min: 0.1, max: 100, step: 0.1 } }}
                  value={form.maxPercent}
                  onChange={(e) => setForm({ ...form, maxPercent: e.target.value })}
                />
                <TextField
                  select
                  fullWidth
                  size="small"
                  required
                  label={t("rules.params.recoveryPeriod")}
                  value={form.recoveryPeriod}
                  onChange={(e) => setForm({ ...form, recoveryPeriod: e.target.value as EmTrendPeriod })}
                >
                  <MenuItem value="Month">{t("trends.periods.Month")}</MenuItem>
                  <MenuItem value="Quarter">{t("trends.periods.Quarter")}</MenuItem>
                </TextField>
              </Stack>
            )}

            {activeRuleType === "RepeatOrganism" && (
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={1.5}>
                  <TextField
                    fullWidth
                    size="small"
                    type="number"
                    required
                    label={t("rules.params.repeatK")}
                    slotProps={{ htmlInput: { min: 2 } }}
                    value={form.k}
                    onChange={(e) => setForm({ ...form, k: e.target.value })}
                  />
                  <TextField
                    fullWidth
                    size="small"
                    type="number"
                    required
                    label={t("rules.params.repeatDays")}
                    slotProps={{ htmlInput: { min: 1 } }}
                    value={form.repeatDays}
                    onChange={(e) => setForm({ ...form, repeatDays: e.target.value })}
                  />
                </Stack>
                <TextField
                  select
                  size="small"
                  required
                  label={t("rules.params.identityLevel")}
                  value={form.repeatLevel}
                  onChange={(e) => setForm({ ...form, repeatLevel: e.target.value as EmIdentityLevel })}
                >
                  <MenuItem value="Species">{t("rules.identityLevels.Species")}</MenuItem>
                  <MenuItem value="Genus">{t("rules.identityLevels.Genus")}</MenuItem>
                </TextField>
              </Stack>
            )}

            {activeRuleType === "ControlChart" && (
              <Stack spacing={1.5}>
                <Typography variant="subtitle2">{t("rules.params.chartRules")}</Typography>
                {CONTROL_CHART_RULE_IDS.map((ruleId) => {
                  const checked = form.chartRules.includes(ruleId);
                  return (
                    <FormControlLabel
                      key={ruleId}
                      control={
                        <Checkbox
                          size="small"
                          checked={checked}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              chartRules: e.target.checked
                                ? [...form.chartRules, ruleId]
                                : form.chartRules.filter((id) => id !== ruleId)
                            })
                          }
                        />
                      }
                      label={t(`rules.chartRuleDescriptions.${ruleId}`)}
                    />
                  );
                })}
                <Button
                  size="small"
                  variant="text"
                  sx={{ alignSelf: "flex-start" }}
                  onClick={() => setForm({ ...form, showChartOverrides: !form.showChartOverrides })}
                >
                  {t("rules.params.chartSettingsToggle")}
                </Button>
                {form.showChartOverrides && (
                  <Stack spacing={1.5}>
                    <TextField
                      select
                      size="small"
                      label={t("rules.params.chartMethod")}
                      value={form.chartMethod}
                      onChange={(e) => setForm({ ...form, chartMethod: e.target.value as LimitMethod | "" })}
                    >
                      <MenuItem value="">{t("rules.params.useDefault")}</MenuItem>
                      <MenuItem value="MovingRange">{t("rules.chartMethods.MovingRange")}</MenuItem>
                      <MenuItem value="StandardDeviation">{t("rules.chartMethods.StandardDeviation")}</MenuItem>
                      <MenuItem value="Percentile">{t("rules.chartMethods.Percentile")}</MenuItem>
                    </TextField>
                    <Stack direction="row" spacing={1.5}>
                      <TextField
                        fullWidth
                        size="small"
                        type="number"
                        label={t("rules.params.alertK")}
                        value={form.alertK}
                        onChange={(e) => setForm({ ...form, alertK: e.target.value })}
                      />
                      <TextField
                        fullWidth
                        size="small"
                        type="number"
                        label={t("rules.params.actionK")}
                        value={form.actionK}
                        onChange={(e) => setForm({ ...form, actionK: e.target.value })}
                      />
                    </Stack>
                    <Stack direction="row" spacing={1.5}>
                      <TextField
                        fullWidth
                        size="small"
                        type="number"
                        label={t("rules.params.alertPercentile")}
                        value={form.alertPercentile}
                        onChange={(e) => setForm({ ...form, alertPercentile: e.target.value })}
                      />
                      <TextField
                        fullWidth
                        size="small"
                        type="number"
                        label={t("rules.params.actionPercentile")}
                        value={form.actionPercentile}
                        onChange={(e) => setForm({ ...form, actionPercentile: e.target.value })}
                      />
                    </Stack>
                    <Stack direction="row" spacing={1.5}>
                      <TextField
                        fullWidth
                        size="small"
                        type="number"
                        label={t("rules.params.movingRangeLength")}
                        value={form.movingRangeLength}
                        onChange={(e) => setForm({ ...form, movingRangeLength: e.target.value })}
                      />
                      <TextField
                        fullWidth
                        size="small"
                        type="number"
                        label={t("rules.params.minimumPoints")}
                        value={form.minimumPoints}
                        onChange={(e) => setForm({ ...form, minimumPoints: e.target.value })}
                      />
                    </Stack>
                    <TextField
                      select
                      size="small"
                      label={t("rules.params.rounding")}
                      value={form.rounding}
                      onChange={(e) => setForm({ ...form, rounding: e.target.value as LimitRounding | "" })}
                    >
                      <MenuItem value="">{t("rules.params.useDefault")}</MenuItem>
                      <MenuItem value="None">{t("rules.roundings.None")}</MenuItem>
                      <MenuItem value="OneDecimal">{t("rules.roundings.OneDecimal")}</MenuItem>
                      <MenuItem value="TwoDecimals">{t("rules.roundings.TwoDecimals")}</MenuItem>
                      <MenuItem value="UpToWholeNumber">{t("rules.roundings.UpToWholeNumber")}</MenuItem>
                    </TextField>
                    <TextField
                      select
                      size="small"
                      label={t("rules.params.excludeOutOfSpec")}
                      slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
                      value={form.excludeOutOfSpec}
                      onChange={(e) =>
                        setForm({ ...form, excludeOutOfSpec: e.target.value as "" | "true" | "false" })
                      }
                    >
                      <MenuItem value="">{t("rules.params.useDefault")}</MenuItem>
                      <MenuItem value="true">{t("rules.params.excludeYes")}</MenuItem>
                      <MenuItem value="false">{t("rules.params.excludeNo")}</MenuItem>
                    </TextField>
                  </Stack>
                )}
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogMode(null)}>{t("common.cancel")}</Button>
          <Button variant="contained" disabled={busy} onClick={handleSubmitDialog}>
            {t("common.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmationDialog
        open={pendingRetire != null}
        title={t("rules.retireTitle")}
        message={t("rules.retireConfirm", {
          type: pendingRetire ? t(`rules.types.${pendingRetire.type}`) : ""
        })}
        onConfirm={handleRetire}
        onCancel={() => setPendingRetire(null)}
        loading={busy}
      />

      <Drawer
        anchor="right"
        open={historyRule != null}
        onClose={() => setHistoryRule(null)}
        slotProps={{ paper: { sx: { width: { xs: "100%", sm: 480 }, p: 2.5 } } }}
      >
        <Stack spacing={2}>
          <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between" }}>
            <Typography variant="h6" component="h2">
              {t("rules.historyTitle")}
            </Typography>
            <IconButton aria-label={t("rules.closeHistory")} onClick={() => setHistoryRule(null)}>
              <CloseIcon />
            </IconButton>
          </Stack>
          {historyError && <Alert severity="error">{historyError}</Alert>}
          {!historyLoading && !historyError && (
            <Table size="small" aria-label={t("rules.historyTitle")}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("rules.columns.version")}</TableCell>
                  <TableCell>{t("rules.effectiveFrom")}</TableCell>
                  <TableCell>{t("rules.columns.parameters")}</TableCell>
                  <TableCell>{t("rules.columns.createdAt")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {historyVersions.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell>{v.versionNo}</TableCell>
                    <TableCell>{v.effectiveFrom}</TableCell>
                    <TableCell sx={{ fontFamily: "monospace", fontSize: 12 }}>{v.parametersJson}</TableCell>
                    <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>
                      {formatDateTimeWithTimeZone(v.createdAtUtc)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Stack>
      </Drawer>
    </Stack>
  );
}
