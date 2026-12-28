import { Fragment, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Collapse,
  FormControlLabel,
  IconButton,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import { visuallyHidden } from "@mui/utils";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { MetaBadge, ToneBadge } from "../../../components/StatusBadge";
import type { StatusTone } from "../../../theme/statusTokens";
import { useHasPermission } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { useWorkflowProfiles } from "../hooks/useWorkflowProfiles";
import {
  workflowTypeLabel,
  type LiveWorkflowType,
  type ProfileCoverage,
  type WorkflowProfileTestRow,
  type WorkflowProfileTypeRow
} from "../types/workflowProfileTypes";
import { AddProfileVersionDialog } from "./AddProfileVersionDialog";
import { ProfileHistoryDrawer } from "./ProfileHistoryDrawer";
import { formatLabCalendarDate } from "../../../utils/formatDate";
import { useTranslation } from "../../../i18n";

interface Scope {
  workflowType: LiveWorkflowType;
  testCode: string | null;
}

const COVERAGE_LABEL: Record<ProfileCoverage, string> = {
  Configured: "coverage.configured",
  Partial: "coverage.partial",
  NeedsConfiguration: "coverage.needsConfiguration"
};
const COVERAGE_TONE: Record<ProfileCoverage, StatusTone> = {
  Configured: "notDetected",
  Partial: "inconclusive",
  NeedsConfiguration: "pending"
};


// Configuration only: effective work units and targets per workflow type, with per-test
// overrides underneath. It never shows analyst figures (no ranking, spec D6).
export function WorkflowProfilesPanel() {
  const { t } = useTranslation("kpi");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const value = (n: number | null) => (n === null ? t("profiles.notSet") : String(n));
  const { overview, coverage, loading, error, reload } = useWorkflowProfiles();
  const canConfigure = useHasPermission(PERMISSIONS.KPI_CONFIGURE_PROFILES);
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [expanded, setExpanded] = useState<Set<LiveWorkflowType>>(new Set());
  const [adding, setAdding] = useState<Scope | null>(null);
  const [history, setHistory] = useState<Scope | null>(null);

  const toggle = (type: LiveWorkflowType) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });

  const needsWork = (c: ProfileCoverage) => c !== "Configured";
  const visibleTests = (row: WorkflowProfileTypeRow): WorkflowProfileTestRow[] =>
    onlyGaps ? row.tests.filter((test) => needsWork(test.coverage)) : row.tests;
  const rows = (overview?.types ?? []).filter(
    (test) => !onlyGaps || needsWork(test.coverage) || test.tests.some((x) => needsWork(x.coverage))
  );

  const gaps = coverage
    ? [
        t("gaps.typesWithoutUnits", { count: coverage.typesWithoutUnits.length }),
        t("gaps.typesWithoutTarget", { count: coverage.typesWithoutTarget.length }),
        t("gaps.testsNeedConfiguration", { count: coverage.testsNeedingConfiguration.length })
      ]
    : [];
  const hasGaps =
    !!coverage &&
    (coverage.typesWithoutUnits.length > 0 ||
      coverage.typesWithoutTarget.length > 0 ||
      coverage.testsNeedingConfiguration.length > 0);

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t("profiles.intro")}
      </Typography>

      {error && <LoadErrorAlert message={error} onRetry={() => void reload()} sx={{ mb: 2 }} />}
      {loading && !overview && <CircularProgress size={24} />}

      {hasGaps && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <Box>{gaps.join(", ")}</Box>
          <FormControlLabel
            control={<Switch size="small" checked={onlyGaps} onChange={(e) => setOnlyGaps(e.target.checked)} />}
            label={t("profiles.needsConfigurationOnly")}
          />
        </Alert>
      )}

      {overview && isPhone && (
        <Stack component="ul" spacing={1.5} aria-label={t("profiles.tableLabel")} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {rows.map((row) => {
            const label = workflowTypeLabel(row.workflowType);
            const open = expanded.has(row.workflowType);
            const tests = visibleTests(row);
            return (
              <Paper component="li" variant="outlined" key={row.workflowType} sx={{ p: 1.5 }}>
                <Stack spacing={1}>
                  <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 1 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{label}</Typography>
                    <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5, justifyContent: "flex-end" }}>
                      <ToneBadge tone={COVERAGE_TONE[row.coverage]} label={t(COVERAGE_LABEL[row.coverage])} />
                      {row.draftCount > 0 && <MetaBadge label={t("profiles.draftCount", { count: row.draftCount })} />}
                    </Stack>
                  </Stack>
                  <Box component="dl" sx={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: 0.5, m: 0, fontSize: 13 }}>
                    <Typography component="dt" sx={{ color: "text.secondary", fontSize: 12.5 }}>{t("profiles.columns.workUnits")}</Typography>
                    <Typography component="dd" sx={{ m: 0, textAlign: "end", fontVariantNumeric: "tabular-nums", fontSize: 13 }}>{value(row.effectiveWorkUnits)}</Typography>
                    <Typography component="dt" sx={{ color: "text.secondary", fontSize: 12.5 }}>{t("profiles.columns.target")}</Typography>
                    <Typography component="dd" sx={{ m: 0, textAlign: "end", fontVariantNumeric: "tabular-nums", fontSize: 13 }}>{value(row.effectiveTargetAnalystDays)}</Typography>
                    <Typography component="dt" sx={{ color: "text.secondary", fontSize: 12.5 }}>{t("profiles.columns.lastChange")}</Typography>
                    <Typography component="dd" sx={{ m: 0, textAlign: "end", fontSize: 13 }}>
                      {row.lastEffectiveFrom ? (
                        <>
                          {formatLabCalendarDate(row.lastEffectiveFrom)}
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                            {row.lastChangeByName}
                          </Typography>
                        </>
                      ) : "—"}
                    </Typography>
                  </Box>
                  <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5, alignItems: "center" }}>
                    <Button
                      size="small"
                      aria-label={t("profiles.showTestsFor", { name: label })}
                      aria-expanded={open}
                      startIcon={open ? <KeyboardArrowDownIcon /> : <KeyboardArrowRightIcon />}
                      onClick={() => toggle(row.workflowType)}
                    >
                      {t(open ? "profiles.hideTests" : "profiles.showTests")}
                    </Button>
                    <Button size="small" onClick={() => setHistory({ workflowType: row.workflowType, testCode: null })}>
                      {t("profiles.history")}
                    </Button>
                    {canConfigure && (
                      <Button size="small" onClick={() => setAdding({ workflowType: row.workflowType, testCode: null })}>
                        {t("profiles.addVersion")}
                      </Button>
                    )}
                  </Stack>
                  <Collapse in={open} unmountOnExit>
                    <Stack component="ul" spacing={1} aria-label={t("profiles.testsOf", { name: label })} sx={{ listStyle: "none", m: 0, p: 0, pt: 1, borderTop: 1, borderColor: "divider" }}>
                      {tests.map((test) => (
                        <Paper component="li" variant="outlined" key={test.testCode} sx={{ p: 1.25, bgcolor: "background.default" }}>
                          <Stack spacing={0.75}>
                            <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 1 }}>
                              <Box>
                                <Typography sx={{ fontWeight: 700, fontSize: 13 }}>{test.testCode}</Typography>
                                <Typography variant="caption" color="text.secondary">{test.testName}</Typography>
                              </Box>
                              <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5, justifyContent: "flex-end" }}>
                                <ToneBadge tone={COVERAGE_TONE[test.coverage]} label={t(COVERAGE_LABEL[test.coverage])} />
                                {test.hasOverride && <MetaBadge label={t("profiles.override")} />}
                              </Stack>
                            </Stack>
                            <Box component="dl" sx={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: 0.5, m: 0 }}>
                              <Typography component="dt" sx={{ color: "text.secondary", fontSize: 12 }}>{t("profiles.columns.workUnits")}</Typography>
                              <Typography component="dd" sx={{ m: 0, textAlign: "end", fontVariantNumeric: "tabular-nums", fontSize: 12.5 }}>{value(test.effectiveWorkUnits)}</Typography>
                              <Typography component="dt" sx={{ color: "text.secondary", fontSize: 12 }}>{t("profiles.columns.target")}</Typography>
                              <Typography component="dd" sx={{ m: 0, textAlign: "end", fontVariantNumeric: "tabular-nums", fontSize: 12.5 }}>{value(test.effectiveTargetAnalystDays)}</Typography>
                            </Box>
                            <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5 }}>
                              <Button size="small" onClick={() => setHistory({ workflowType: row.workflowType, testCode: test.testCode })}>
                                {t("profiles.history")}
                              </Button>
                              {canConfigure && (
                                <Button size="small" onClick={() => setAdding({ workflowType: row.workflowType, testCode: test.testCode })}>
                                  {test.hasOverride ? t("profiles.addVersion") : t("profiles.addOverride")}
                                </Button>
                              )}
                            </Stack>
                          </Stack>
                        </Paper>
                      ))}
                      {tests.length === 0 && (
                        <Typography component="li" variant="body2" color="text.secondary">
                          {t("profiles.noTests")}
                        </Typography>
                      )}
                    </Stack>
                  </Collapse>
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      )}

      {overview && !isPhone && (
        <TableContainer role="region" aria-label={t("profiles.tableLabel")} tabIndex={0} sx={{ position: "relative" }}>
        <Table size="small" aria-label={t("profiles.tableLabel")}>
          <TableHead>
            <TableRow>
              <TableCell><Box component="span" sx={visuallyHidden}>{t("profiles.columns.tests")}</Box></TableCell>
              <TableCell>{t("profiles.columns.workflowType")}</TableCell>
              <TableCell align="right">{t("profiles.columns.workUnits")}</TableCell>
              <TableCell align="right">{t("profiles.columns.target")}</TableCell>
              <TableCell>{t("profiles.columns.lastChange")}</TableCell>
              <TableCell>{t("profiles.columns.status")}</TableCell>
              <TableCell><Box component="span" sx={visuallyHidden}>{t("profiles.columns.actions")}</Box></TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => {
              const label = workflowTypeLabel(row.workflowType);
              const open = expanded.has(row.workflowType);
              return (
                <Fragment key={row.workflowType}>
                  <TableRow hover>
                    <TableCell padding="checkbox">
                      <IconButton size="small" aria-label={t("profiles.showTestsFor", { name: label })} aria-expanded={open} onClick={() => toggle(row.workflowType)}>
                        {open ? <KeyboardArrowDownIcon /> : <KeyboardArrowRightIcon />}
                      </IconButton>
                    </TableCell>
                    <TableCell>{label}</TableCell>
                    <TableCell align="right">{value(row.effectiveWorkUnits)}</TableCell>
                    <TableCell align="right">{value(row.effectiveTargetAnalystDays)}</TableCell>
                    <TableCell>
                      {row.lastEffectiveFrom ? (
                        <>
                          <Typography variant="body2">{formatLabCalendarDate(row.lastEffectiveFrom)}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {row.lastChangeByName}
                          </Typography>
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5}>
                        <ToneBadge tone={COVERAGE_TONE[row.coverage]} label={t(COVERAGE_LABEL[row.coverage])} />
                        {row.draftCount > 0 && <MetaBadge label={t("profiles.draftCount", { count: row.draftCount })} />}
                      </Stack>
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small" onClick={() => setHistory({ workflowType: row.workflowType, testCode: null })}>
                        {t("profiles.history")}
                      </Button>
                      {canConfigure && (
                        <Button size="small" onClick={() => setAdding({ workflowType: row.workflowType, testCode: null })}>
                          {t("profiles.addVersion")}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell colSpan={7} sx={{ py: 0, borderBottom: open ? undefined : "none" }}>
                      <Collapse in={open} unmountOnExit>
                        <Table size="small" sx={{ my: 1 }} aria-label={t("profiles.testsOf", { name: label })}>
                          <TableHead>
                            <TableRow>
                              <TableCell>{t("profiles.columns.test")}</TableCell>
                              <TableCell>{t("profiles.columns.name")}</TableCell>
                              <TableCell align="right">{t("profiles.columns.workUnits")}</TableCell>
                              <TableCell align="right">{t("profiles.columns.target")}</TableCell>
                              <TableCell>{t("profiles.columns.status")}</TableCell>
                              <TableCell><Box component="span" sx={visuallyHidden}>{t("profiles.columns.actions")}</Box></TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {visibleTests(row).map((test) => (
                              <TableRow key={test.testCode}>
                                <TableCell>{test.testCode}</TableCell>
                                <TableCell>{test.testName}</TableCell>
                                <TableCell align="right">{value(test.effectiveWorkUnits)}</TableCell>
                                <TableCell align="right">{value(test.effectiveTargetAnalystDays)}</TableCell>
                                <TableCell>
                                  <Stack direction="row" spacing={0.5}>
                                    <ToneBadge tone={COVERAGE_TONE[test.coverage]} label={t(COVERAGE_LABEL[test.coverage])} />
                                    {test.hasOverride && <MetaBadge label={t("profiles.override")} />}
                                  </Stack>
                                </TableCell>
                                <TableCell align="right">
                                  <Button
                                    size="small"
                                    onClick={() => setHistory({ workflowType: row.workflowType, testCode: test.testCode })}
                                  >
                                    {t("profiles.history")}
                                  </Button>
                                  {canConfigure && (
                                    <Button
                                      size="small"
                                      onClick={() => setAdding({ workflowType: row.workflowType, testCode: test.testCode })}
                                    >
                                      {test.hasOverride ? t("profiles.addVersion") : t("profiles.addOverride")}
                                    </Button>
                                  )}
                                </TableCell>
                              </TableRow>
                            ))}
                            {visibleTests(row).length === 0 && (
                              <TableRow>
                                <TableCell colSpan={6}>
                                  <Typography variant="body2" color="text.secondary">
                                    {t("profiles.noTests")}
                                  </Typography>
                                </TableCell>
                              </TableRow>
                            )}
                          </TableBody>
                        </Table>
                      </Collapse>
                    </TableCell>
                  </TableRow>
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
        </TableContainer>
      )}

      {adding && (
        <AddProfileVersionDialog
          open
          workflowType={adding.workflowType}
          testCode={adding.testCode}
          onClose={() => setAdding(null)}
          onDone={() => void reload()}
        />
      )}
      {history && (
        <ProfileHistoryDrawer
          open
          workflowType={history.workflowType}
          testCode={history.testCode}
          onClose={() => setHistory(null)}
          onChanged={() => void reload()}
        />
      )}
    </Box>
  );
}
