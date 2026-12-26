import { printTokens } from "../../../../theme/printTokens";
import { useReportDownload } from "../../services/useReportDownload";
import { saveServerDownload } from "../../services/serverDownload";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Checkbox, CircularProgress, FormControl, FormControlLabel, Grid, InputLabel, MenuItem, Paper,
  Select, Stack, Tab, Tabs, TextField, Tooltip, Typography, useMediaQuery, useTheme
} from "@mui/material";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import ImageIcon from "@mui/icons-material/Image";
import PublishedWithChangesIcon from "@mui/icons-material/PublishedWithChanges";
import PostAddIcon from "@mui/icons-material/PostAdd";
import LibraryAddIcon from "@mui/icons-material/LibraryAdd";
import ArticleIcon from "@mui/icons-material/Article";
import CompareArrowsIcon from "@mui/icons-material/CompareArrows";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import { toast } from "sonner";
import { DateField } from "../../../../components/DateField";
import { useHasPermission } from "../../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../../routes/routes";
import { ReportingService } from "../../services/ReportingService";
import { ControlChartService } from "../../services/ControlChartService";
import { LocationCascadeFilter, hasLocationHierarchy } from "../LocationCascadeFilter";
import { RecordDetailDialog } from "../RecordDetailDialog";
import { ConfirmationDialog } from "../../../../components/ConfirmationDialog";
import { GatedAction } from "../../../../components/GatedAction";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import type { ActionAvailability } from "../../../../hooks/useActionAvailability";
import { CompareDialog } from "../CompareDialog";
import { captureChartsAsPng } from "../../utils/chartExport";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { printFontFamily } from "../../../../theme/palette";
import { serverMessage } from "../../../../utils/errorMessage";
import { toDateInputValue } from "../../utils/dateRange";
import { QualitativeEventItem, ResultRecordItem, SampleCategory, TestCodeOption } from "../../types/reportingTypes";
import {
  AppliedLimit, CHART_KINDS, CapabilityBasis, ChartKind, ControlChartCriteria, ControlChartPoint, ControlChartResult,
  ControlChartSettings, DEFAULT_SETTINGS, LimitMethod, LimitReviewResult, LimitRounding, ReportFormat, ReportItem, RULE_LABELS
} from "../../types/controlChartTypes";
import { percentileWarning } from "./percentileLines";
import { SpcCaptureKeySvg, SpcChart, SpcChartOptions, SpcUnifiedKey, buildChartKeyModel, fmt, useSpcColors } from "./SpcCharts";
import { ChartValues, PlotKind, RecordLink, useChartSummary } from "./ChartTables";
import { SettingsSection } from "./SettingsSection";
import { ChartWithTable } from "../../../../components/ChartWithTable";
import { SectionTitle } from "../../../../components/SectionTitle";
import { StatusBadge, ToneBadge } from "../../../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../../../components/lab/DetailTable";
import { ApplyCandidate, ApplyLimitsDialog } from "./ApplyLimitsDialog";
import { ReportBuilderDrawer } from "./ReportBuilderDrawer";
import { withUnit } from "../../../../utils/reportedValue";
import { formatDateTimeWithTimeZone, formatUtcDateTime } from "../../../../utils/formatDate";
import { useTranslation } from "../../../../i18n";
import type { StatusTone } from "../../../../theme/statusTokens";

// Report charts are captured at this width whatever the screen size, so
// every figure in a report has the same proportions and text size.
const CAPTURE_WIDTH = 960;

type View = "chart" | "review" | "events";

// What a result on screen was drawn from: the criteria and settings sent to the server, a key of them, and
// the reload it answered. Everything said about the result comes from here, never from the form.
interface Source {
  criteria: ControlChartCriteria;
  settings: ControlChartSettings;
  key: string;
  reload: number;
}

const chartKey = (c: ControlChartCriteria, s: ControlChartSettings) => JSON.stringify([
  c.category, c.testCode, c.subjectName, c.fromDate, c.toDate, c.calculationFrom, c.calculationTo, c.approvedOnly,
  c.capabilityBasis, c.capabilityBasis === "Custom" ? [c.customLsl, c.customUsl] : null, s
]);
const reviewKey = (c: ControlChartCriteria, s: ControlChartSettings) =>
  JSON.stringify([c.category, c.testCode, c.fromDate, c.toDate, c.approvedOnly, s]);
const eventsKey = (c: ControlChartCriteria) => JSON.stringify([c.category, c.testCode, c.subjectName, c.fromDate, c.toDate]);

// An action that cannot be taken stays focusable and says why.
const blockedBy = (reason: string | null): ActionAvailability => ({
  get: () => (reason ? { allowed: false, reason } : null), loading: false, failed: false, refresh: () => {}
});

// The thrown error's own message when it has one, else the caller's fallback.
const failureMessage = (e: unknown, fallback: string): string => (e instanceof Error && e.message ? e.message : fallback);

const DEFAULT_OPTIONS: SpcChartOptions = {
  showLowerLimits: false, showConfiguredLimits: true, showRuleNumbers: true, showValueLabels: true, showPercentiles: true
};

// The page keeps its criteria, settings and report queue for the whole
// browser session (tab switches, navigation, reloads) until the user
// presses Reset. Storage can be blocked or full, so every access is guarded
// and the page still works without it.
const SESSION_KEY = "microlims.controlCharts.session";
const REPORT_KEY = "microlims.controlCharts.report";

interface SessionState {
  criteria: ControlChartCriteria;
  settings: ControlChartSettings;
  view: View;
  chartKind: ChartKind;
  options: SpcChartOptions;
}

function readStored<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or blocked storage - the in-memory copy still holds it; drop
    // the stored one so a reload can't bring back an older version.
    try { sessionStorage.removeItem(key); } catch { /* blocked */ }
  }
}

function readSession(): SessionState {
  const s = readStored<Partial<SessionState>>(SESSION_KEY) ?? {};
  return {
    criteria: { ...defaultCriteria(), ...s.criteria },
    settings: { ...DEFAULT_SETTINGS, ...s.settings },
    view: s.view ?? "chart",
    chartKind: s.chartKind ?? "imr",
    options: { ...DEFAULT_OPTIONS, ...s.options }
  };
}

// Opens the page on one test and subject (e.g. "Analyze trend" from Record
// Search), keeping the user's other settings.
export function presetControlChart(p: { category: SampleCategory; testCode: string; subjectName: string }) {
  const s = readSession();
  writeStored(SESSION_KEY, { ...s, criteria: { ...s.criteria, ...p }, view: "chart" });
}

// Module copy too, so a queue too large for sessionStorage still survives tab switches.
let persistedReportItems: ReportItem[] = readStored<ReportItem[]>(REPORT_KEY) ?? [];

const chartLabel = (kind: ChartKind) => CHART_KINDS.find((k) => k.value === kind)?.label ?? kind;

function ImrSharedKey({ result, options, width, compact = false }: {
  result: ControlChartResult; options: SpcChartOptions; width?: number; compact?: boolean;
}) {
  const c = useSpcColors();
  const model = useMemo(
    () => buildChartKeyModel(["individuals", "movingRange"], result, options),
    [result, options]
  );
  return width
    ? <SpcCaptureKeySvg model={model} width={width} c={c} />
    : <SpcUnifiedKey model={model} c={c} compact={compact} />;
}

function ChartBody({ kind, result, options, width, onPointClick }: {
  kind: ChartKind; result: ControlChartResult; options: SpcChartOptions; width?: number; onPointClick?: (p: ControlChartPoint) => void;
}) {
  const { t } = useTranslation("reports");
  if (kind === "imr") {
    return (
      <>
        <SpcChart
          kind="individuals" result={result} options={options} height={340} width={width}
          hideKey svgTitle={t("controlChart.spc.titleIndividuals")} onPointClick={onPointClick}
        />
        <SpcChart
          kind="movingRange" result={result} options={options} height={240} width={width}
          hideKey svgTitle={t("controlChart.spc.titleMovingRange")} onPointClick={onPointClick}
        />
        <ImrSharedKey result={result} options={options} width={width} />
      </>
    );
  }
  return <SpcChart kind={kind} result={result} options={options} height={400} width={width} onPointClick={onPointClick} />;
}

const CATEGORY_KEYS: SampleCategory[] = [
  "EnvironmentalMonitoring", "Water", "AfterCleaning", "FinishedProduct", "RawMaterial", "PackagingMaterial"
];

// Only these configurations carry alert/action limits the analysis can replace.
const LIMIT_CATEGORIES: SampleCategory[] = ["EnvironmentalMonitoring", "Water"];

const METHOD_KEYS: LimitMethod[] = ["MovingRange", "StandardDeviation", "Percentile"];

const ROUNDING_KEYS: LimitRounding[] = ["None", "OneDecimal", "TwoDecimals", "UpToWholeNumber"];

const BASIS_KEYS: CapabilityBasis[] = ["SpecLimit", "ActionLimit", "AlertLimit", "Custom"];

const NO_CANDIDATES: ApplyCandidate[] = [];

function defaultCriteria(): ControlChartCriteria {
  const to = new Date();
  const from = new Date(to);
  from.setFullYear(from.getFullYear() - 1);
  return {
    category: "",
    testCode: "",
    subjectName: "",
    fromDate: toDateInputValue(from),
    toDate: toDateInputValue(to),
    calculationFrom: "",
    calculationTo: "",
    approvedOnly: false,
    capabilityBasis: "SpecLimit",
    customLsl: "",
    customUsl: ""
  };
}

function methodSummary(s: ControlChartSettings, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const oos = s.excludeOutOfSpec ? t("controlChart.summary.oosExcluded") : "";
  if (s.method === "Percentile") {
    return t("controlChart.summary.percentile", { alert: s.alertPercentile, action: s.actionPercentile, oos });
  }
  const sigma = s.method === "StandardDeviation" ? "SD" : t("controlChart.summary.mrSigma", { span: s.movingRangeLength });
  return t("controlChart.summary.sigma", { alert: s.alertK, action: s.actionK, sigma, oos });
}

function capabilityTone(v: number | null): StatusTone {
  if (v == null) return "pending";
  if (v >= 1.33) return "notDetected";
  if (v >= 1) return "inconclusive";
  return "detected";
}

type Section = "limits" | "rules" | "capability";
const CLOSED: Record<Section, boolean> = { limits: false, rules: false, capability: false };
const LIMIT_SETTINGS = [
  "method", "alertK", "actionK", "alertPercentile", "actionPercentile", "movingRangeLength", "rounding", "minimumPoints", "excludeOutOfSpec"
] as const;

// The sections holding a value other than the default: where a refused setting can be.
const changedSections = (c: ControlChartCriteria, s: ControlChartSettings): Partial<Record<Section, boolean>> => ({
  ...(LIMIT_SETTINGS.some((k) => s[k] !== DEFAULT_SETTINGS[k]) || c.calculationFrom || c.calculationTo ? { limits: true } : {}),
  ...(s.rules.join(",") !== DEFAULT_SETTINGS.rules.join(",") ? { rules: true } : {}),
  ...(c.capabilityBasis !== "SpecLimit" ? { capability: true } : {})
});

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function ControlChartTab() {
  const { t } = useTranslation("reports");
  const { download, busy: downloading, activeKey } = useReportDownload(t("controlChart.errors.exportFailed"));
  const theme = useTheme();
  const isCompact = useMediaQuery(theme.breakpoints.down("sm"));
  const canManageLimits = useHasPermission(PERMISSIONS.MASTER_DATA_MANAGE);

  const [testCodes, setTestCodes] = useState<TestCodeOption[]>([]);
  const [subjectNames, setSubjectNames] = useState<string[]>([]);
  const [categories, setCategories] = useState<SampleCategory[]>([]);
  const [optionsFailed, setOptionsFailed] = useState(false);

  const [initial] = useState(readSession);
  const [criteria, setCriteria] = useState<ControlChartCriteria>(initial.criteria);
  const [settings, setSettings] = useState<ControlChartSettings>(initial.settings);
  const [view, setView] = useState<View>(initial.view);
  const [chartKind, setChartKind] = useState<ChartKind>(initial.chartKind);
  const [options, setOptions] = useState<SpcChartOptions>(initial.options);

  useEffect(() => {
    writeStored(SESSION_KEY, { criteria, settings, view, chartKind, options });
  }, [criteria, settings, view, chartKind, options]);

  const [chart, setChart] = useState<ControlChartResult | null>(null);
  // What the displayed chart was drawn from (the inputs are debounced, so they can be ahead of it).
  const [chartSource, setChartSource] = useState<Source | null>(null);
  const [reportItems, setReportItemsState] = useState<ReportItem[]>(persistedReportItems);
  const [reportOpen, setReportOpen] = useState(false);
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [offscreen, setOffscreen] = useState<{ result: ControlChartResult; kind: ChartKind; key: number } | null>(null);
  const offscreenRef = useRef<HTMLDivElement>(null);
  const offscreenDone = useRef<((el: HTMLElement) => void) | null>(null);
  const [review, setReview] = useState<LimitReviewResult | null>(null);
  const [reviewSource, setReviewSource] = useState<Source | null>(null);
  // The events and the criteria they answer: they are listed for no other criteria.
  const [eventsAnswer, setEventsAnswer] = useState<{ key: string; events: QualitativeEventItem[] } | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ view: View; message: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The candidates and what they were calculated from, fixed when the dialog opens.
  const [applying, setApplying] = useState<{ candidates: ApplyCandidate[]; source: Source; fromChart: boolean } | null>(null);
  const [resetAsked, setResetAsked] = useState(false);
  const [openSections, setOpenSections] = useState(CLOSED);
  const toggle = (k: Section) => setOpenSections((o) => ({ ...o, [k]: !o[k] }));
  const uid = useId();
  const chartSummary = useChartSummary();
  const [drillDown, setDrillDown] = useState<ResultRecordItem | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    ReportingService.getFilterOptions(controller.signal)
      .then((opts) => {
        if (controller.signal.aborted) return;
        setTestCodes(opts?.testCodes ?? []);
        setSubjectNames(opts?.subjectNames ?? []);
        setCategories((opts?.categories ?? []) as SampleCategory[]);
      })
      .catch(() => { if (!controller.signal.aborted) setOptionsFailed(true); });
    return () => controller.abort();
  }, []);

  // Debounce a string: a fresh object every render never settles, so each
  // finished fetch re-rendered, re-armed the timer and fetched again forever.
  const query = useDebounced(JSON.stringify({ criteria, settings, view }), 350);

  useEffect(() => {
    const { criteria: c, settings: s, view: v } = JSON.parse(query) as { criteria: ControlChartCriteria; settings: ControlChartSettings; view: View };
    if (!c.category || !c.testCode || (v === "chart" && !c.subjectName)) {
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const request = v === "chart"
      ? ControlChartService.getChart(c, s).then((r) => { if (!cancelled) { setChart(r); setChartSource({ criteria: c, settings: s, key: chartKey(c, s), reload: reloadKey }); } })
      : v === "review"
        ? ControlChartService.getLimitReview(c, s).then((r) => { if (!cancelled) { setReview(r); setReviewSource({ criteria: c, settings: s, key: reviewKey(c, s), reload: reloadKey }); setSelected(new Set()); } })
        : ReportingService.getQualitativeEvents({
          testCode: c.testCode, subjectName: c.subjectName || undefined, category: c.category,
          fromDate: c.fromDate ? `${c.fromDate}T00:00:00.000Z` : undefined, toDate: c.toDate ? `${c.toDate}T23:59:59.999Z` : undefined
        }).then((r) => { if (!cancelled) setEventsAnswer({ key: eventsKey(c), events: r.events }); });
    request
      .catch((e: unknown) => {
        if (!cancelled) {
          setError({ view: v, message: serverMessage(e) ?? t("controlChart.errors.loadAnalysis") });
          if ((e as { response?: { status?: number } } | null)?.response?.status === 400) {
            setOpenSections((o) => ({ ...o, ...changedSections(c, s) }));
          }
        }
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [query, reloadKey, t]);

  const set = <K extends keyof ControlChartCriteria>(k: K, v: ControlChartCriteria[K]) => setCriteria((c) => ({ ...c, [k]: v }));
  const setS = <K extends keyof ControlChartSettings>(k: K, v: ControlChartSettings[K]) => setSettings((s) => ({ ...s, [k]: v }));
  const numberField = (k: "alertK" | "actionK" | "alertPercentile" | "actionPercentile" | "minimumPoints", label: string) => (
    <TextField size="small" type="number" label={label} value={settings[k]}
      onChange={(e) => setS(k, e.target.value === "" ? 0 : Number(e.target.value))}
      slotProps={{ htmlInput: { step: "any", "aria-label": label } }} sx={{ flex: 1 }} />
  );

  const categoryOptions = useMemo(
    () => Array.from(new Set<SampleCategory>([...LIMIT_CATEGORIES, ...categories])).filter((c) => c !== "GPT"),
    [categories]
  );
  // A result is current only when it was drawn from the criteria and settings on screen, by the latest
  // reload, and no load is running or has failed.
  const failure = error?.view === view ? error.message : null;
  const isStale = (source: Source | null, key: string) =>
    !source || !!failure || loading || source.reload !== reloadKey || source.key !== key;
  const chartStale = isStale(chartSource, chartKey(criteria, settings));
  const reviewStale = isStale(reviewSource, reviewKey(criteria, settings));
  const staleReason = failure ? t("controlChart.stale.failed") : t("controlChart.stale.loading");
  const events = !failure && eventsAnswer?.key === eventsKey(criteria) ? eventsAnswer.events : null;
  const canApply = (source: Source | null) =>
    !!source && source.criteria.category !== "" && LIMIT_CATEGORIES.includes(source.criteria.category);

  // Only the record asked for last is opened; a slower earlier one is aborted and ignored.
  const recordRequest = useRef<AbortController | null>(null);
  useEffect(() => () => recordRequest.current?.abort(), []);
  const openRecord = async (recordId: number) => {
    recordRequest.current?.abort();
    const controller = new AbortController();
    recordRequest.current = controller;
    try {
      const record = await ReportingService.getResultById(recordId, controller.signal);
      if (!controller.signal.aborted) setDrillDown(record);
    } catch {
      if (!controller.signal.aborted) toast.error(t("controlChart.errors.loadRecord"));
    }
  };
  const handlePointClick = (p: ControlChartPoint) => openRecord(p.recordId);

  const resetAll = () => {
    setResetAsked(false);
    setOpenSections(CLOSED);
    recordRequest.current?.abort();
    setCriteria(defaultCriteria());
    setSettings(DEFAULT_SETTINGS);
    setView("chart");
    setChartKind("imr");
    setOptions(DEFAULT_OPTIONS);
    setChart(null);
    setChartSource(null);
    setReview(null);
    setReviewSource(null);
    setEventsAnswer(null);
    setSelected(new Set());
    setError(null);
    setReportItems([]);
  };

  // ---- Capture & report ----------------------------------------------

  const setReportItems = (items: ReportItem[]) => {
    persistedReportItems = items;
    writeStored(REPORT_KEY, items.length ? items : null);
    setReportItemsState(items);
  };

  // Once the off-screen chart has rendered (two frames: mount, then paint)
  // hand its container to whoever asked for the capture.
  useEffect(() => {
    if (!offscreen || !offscreenRef.current) return;
    const el = offscreenRef.current;
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => offscreenDone.current?.(el)); });
    return () => cancelAnimationFrame(raf);
  }, [offscreen]);

  // Draws a chart off-screen, in the light theme at CAPTURE_WIDTH, and
  // returns it as a PNG data URL - identical output whatever the viewer's
  // screen size or dark mode.
  const captureChart = (result: ControlChartResult, kind: ChartKind) =>
    new Promise<string>((resolve, reject) => {
      offscreenDone.current = (el) => {
        offscreenDone.current = null;
        captureChartsAsPng(el).then(resolve, reject).finally(() => setOffscreen(null));
      };
      setOffscreen({ result, kind, key: Date.now() });
    });

  const newItem = (result: ControlChartResult, kind: ChartKind, image: string, c: ControlChartCriteria, s: ControlChartSettings): ReportItem => ({
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    title: `${result.testDisplayName} - ${result.subjectName}`,
    chartKind: kind,
    chartLabel: chartLabel(kind),
    subjectName: result.subjectName,
    testDisplayName: result.testDisplayName,
    criteria: { ...c, subjectName: result.subjectName },
    settings: { ...s, rules: [...s.rules] },
    image
  });

  const exportPng = async () => {
    if (!chart || chart.points.length === 0) return;
    try {
      const url = await captureChart(chart, chartKind);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${chartSource?.criteria.testCode ?? ""}_${chart.subjectName}_${chartKind}.png`.replace(/\s+/g, "_");
      a.click();
    } catch (e: unknown) {
      toast.error(failureMessage(e, t("controlChart.errors.captureChart")));
    }
  };

  const addChartToReport = async () => {
    if (!chart || !chartSource) return;
    try {
      const image = await captureChart(chart, chartKind);
      setReportItems([...persistedReportItems, newItem(chart, chartKind, image, chartSource.criteria, chartSource.settings)]);
      toast.success(t("controlChart.toasts.addedOne", { subject: chart.subjectName }));
    } catch (e: unknown) {
      toast.error(failureMessage(e, t("controlChart.errors.captureChart")));
    }
  };

  // Charts every location in the review that has results, with the
  // review's own criteria (no separate calculation window), and queues them.
  const addAllToReport = async () => {
    if (!review || !reviewSource || reviewStale) return;
    const subjects = review.rows.filter((r) => r.count > 0).map((r) => r.subjectName);
    const c = { ...reviewSource.criteria, calculationFrom: "", calculationTo: "" };
    const s = { ...reviewSource.settings, rules: [...reviewSource.settings.rules] };
    setBatch({ done: 0, total: subjects.length });
    const added: ReportItem[] = [];
    try {
      for (const subjectName of subjects) {
        const result = await ControlChartService.getChart({ ...c, subjectName }, s);
        added.push(newItem(result, chartKind, await captureChart(result, chartKind), c, s));
        setBatch({ done: added.length, total: subjects.length });
      }
      toast.success(t("controlChart.toasts.addedMany", { count: added.length }));
    } catch (e: unknown) {
      toast.error(serverMessage(e) ?? failureMessage(e, t("controlChart.errors.addSomeCharts")));
    } finally {
      if (added.length) setReportItems([...persistedReportItems, ...added]);
      setBatch(null);
    }
  };

  const generateReport = async (title: string, notes: string, includeSummary: boolean, format: ReportFormat) => {
    const { blob, fileName } = await ControlChartService.downloadReport(title, notes, includeSummary, format, reportItems);
    saveServerDownload(blob, fileName);
    toast.success(t("controlChart.toasts.downloaded", { fileName }));
  };

  const exportPointsCsv = () => {
    if (chartSource) void download(signal => ControlChartService.exportPoints(chartSource.criteria, chartSource.settings, signal), "pointsCsv");
  };

  const exportReviewCsv = () => {
    if (reviewSource) void download(signal => ControlChartService.exportReview(reviewSource.criteria, reviewSource.settings, signal), "reviewCsv");
  };

  // ---- Apply ----------------------------------------------------------

  // From the single chart the limits are estimated over the calculation window, so that window is what
  // the server must recompute over.
  const applyPeriod = ({ source, fromChart }: { source: Source; fromChart: boolean }) => {
    const c = source.criteria;
    return fromChart
      ? { fromDate: c.calculationFrom || c.fromDate, toDate: c.calculationTo || c.toDate }
      : { fromDate: c.fromDate, toDate: c.toDate };
  };

  const basisSummary = () => {
    if (!applying) return "";
    const { source } = applying;
    const period = applyPeriod(applying);
    return t("controlChart.summary.basis", {
      method: methodSummary(source.settings, t),
      rounding: t(`controlChart.rounding.${source.settings.rounding}`).toLowerCase(),
      from: period.fromDate || t("controlChart.summary.start"),
      to: period.toDate || t("controlChart.summary.now"),
      approvedOnly: source.criteria.approvedOnly ? t("controlChart.summary.approvedOnly") : ""
    });
  };

  const openApplyFromChart = () => {
    if (!chart || !chartSource || chartStale) return;
    const s = chart.statistics;
    setApplying({
      source: chartSource,
      fromChart: true,
      candidates: chart.limitTargets.map((t) => ({
        target: t, subjectName: chart.subjectName, proposedAlert: s.limits.alertUpper, proposedAction: s.limits.actionUpper,
        count: s.count, belowMinimumPoints: s.belowMinimumPoints
      }))
    });
  };

  const reviewCandidates: (ApplyCandidate & { key: string })[] = useMemo(
    () => (review?.rows ?? []).flatMap((r) => r.limitTargets.map((t) => ({
      key: `${t.kind}:${t.configurationId}`, target: t, subjectName: r.subjectName, proposedAlert: r.proposedAlert,
      proposedAction: r.proposedAction, count: r.count, belowMinimumPoints: r.belowMinimumPoints
    }))),
    [review]
  );

  const openApplyFromReview = () => {
    if (!reviewSource || reviewStale) return;
    setApplying({ source: reviewSource, fromChart: false, candidates: reviewCandidates.filter((c) => selected.has(c.key)) });
  };

  const submitApply = (items: Parameters<typeof ControlChartService.applyLimits>[2], reason: string, password: string) => {
    if (!applying) return Promise.resolve([] as AppliedLimit[]);
    const c = applying.source.criteria;
    return ControlChartService.applyLimits(
      { testCode: c.testCode, category: c.category as SampleCategory, approvedOnly: c.approvedOnly, ...applyPeriod(applying) },
      applying.source.settings, items, reason, password);
  };

  const onApplied = (applied: AppliedLimit[]) => {
    setApplying(null);
    setSelected(new Set());
    toast.success(t("controlChart.toasts.limitsUpdated", { locations: applied.map((a) => a.location).join(", ") }));
    setReloadKey((k) => k + 1);
  };

  // ---- Render ---------------------------------------------------------

  const shownSource = view === "chart" ? chartSource : view === "review" ? reviewSource : null;
  const shownKey = view === "chart" ? chartKey(criteria, settings) : reviewKey(criteria, settings);
  const estimateWindow = view === "chart" && (criteria.calculationFrom || criteria.calculationTo)
    ? t("controlChart.sections.window", {
      from: criteria.calculationFrom || t("controlChart.summary.start"), to: criteria.calculationTo || t("controlChart.summary.now")
    })
    : "";
  const limitsSummary = t("controlChart.sections.limitsSummary", {
    method: methodSummary(settings, t) + (settings.excludeOutOfSpec ? "" : t("controlChart.sections.oosIncluded")),
    rounding: t(`controlChart.rounding.${settings.rounding}`).toLowerCase(),
    minimum: settings.minimumPoints,
    window: estimateWindow
  });
  const rulesSummary = settings.rules.length
    ? t("controlChart.sections.rulesSummary", { rules: settings.rules.join(", ") })
    : t("controlChart.sections.noRules");
  const capabilitySummary = criteria.capabilityBasis === "Custom"
    ? t("controlChart.sections.customSummary", { lsl: criteria.customLsl || "—", usl: criteria.customUsl || "—" })
    : t(`controlChart.basis.${criteria.capabilityBasis}`);
  const plots: PlotKind[] = chartKind === "imr" ? ["individuals", "movingRange"] : [chartKind];
  const stats = chart?.statistics;
  const cap = stats?.capability;
  const flaggedPoints = chart?.points.filter((p) => p.rules.length > 0) ?? [];

  const reviewEntries = review
    ? review.rows.flatMap((r) => {
      const lines = r.limitTargets.length ? r.limitTargets : [null];
      return lines.map((tItem) => ({ r, tItem, key: tItem ? `${tItem.kind}:${tItem.configurationId}` : `none:${r.subjectName}` }));
    })
    : [];
  const reviewDelta = (a: number | null, b: number | null) => (a != null && b != null ? fmt(a - b) : "—");
  const reviewColumns: DetailColumn<typeof reviewEntries[number]>[] = [
    ...(canApply(reviewSource) ? [{
      key: "select",
      label: t("controlChart.review.select"),
      hiddenLabel: true,
      render: ({ r, tItem, key }: typeof reviewEntries[number]) => {
        const selectable = !!tItem && r.proposedAction != null && r.proposedAlert != null;
        return (
          <Checkbox size="small" disabled={!selectable || !canManageLimits} checked={selected.has(key)}
            slotProps={{ input: { "aria-label": t("controlChart.review.selectLocationAria", { subject: r.subjectName }) } }}
            onChange={(e) => setSelected((s) => {
              const next = new Set(s);
              if (e.target.checked) next.add(key); else next.delete(key);
              return next;
            })} />
        );
      }
    }] : []),
    {
      key: "location",
      label: t("controlChart.review.location"),
      rowHeader: true,
      render: ({ r, tItem }) => (
        <Box>
          <Button size="small" sx={{ p: 0, minHeight: 24, minWidth: 0, textTransform: "none", fontWeight: 600 }}
            onClick={() => { setCriteria((c) => ({ ...c, subjectName: r.subjectName })); setView("chart"); }}>
            {r.subjectName}
          </Button>
          {tItem?.detail && <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{tItem.detail}</Typography>}
        </Box>
      )
    },
    { key: "config", label: t("controlChart.review.configuration"), render: ({ tItem }) => (tItem ? (tItem.testType ?? tItem.testCode) : t("controlChart.review.notConfigured")) },
    {
      key: "n",
      label: "n",
      numeric: true,
      render: ({ r }) => (
        <Box component="span" sx={{ color: r.belowMinimumPoints ? "error.main" : undefined, fontWeight: r.belowMinimumPoints ? 700 : undefined }}>
          {r.count}
        </Box>
      )
    },
    { key: "mean", label: t("controlChart.review.mean"), numeric: true, render: ({ r }) => fmt(r.mean) },
    { key: "sd", label: "SD", numeric: true, render: ({ r }) => fmt(r.standardDeviation) },
    { key: "sigma", label: t("controlChart.review.sigmaUsed"), numeric: true, render: ({ r }) => fmt(r.sigmaUsed) },
    { key: "newAlert", label: t("controlChart.review.newAlert"), numeric: true, render: ({ r, tItem }) => <Box component="span" sx={{ fontWeight: 700 }}>{r.proposedAlert != null ? withUnit(fmt(r.proposedAlert), tItem?.unit || review?.unit) : "—"}</Box> },
    { key: "newAction", label: t("controlChart.review.newAction"), numeric: true, render: ({ r, tItem }) => <Box component="span" sx={{ fontWeight: 700 }}>{r.proposedAction != null ? withUnit(fmt(r.proposedAction), tItem?.unit || review?.unit) : "—"}</Box> },
    { key: "curAlert", label: t("controlChart.review.currentAlert"), numeric: true, render: ({ r, tItem }) => (tItem?.alertLimit ? withUnit(tItem.alertLimit, tItem.unit || review?.unit) : r.currentAlert != null ? withUnit(fmt(r.currentAlert), tItem?.unit || review?.unit) : "—") },
    { key: "curAction", label: t("controlChart.review.currentAction"), numeric: true, render: ({ r, tItem }) => (tItem?.actionLimit ? withUnit(tItem.actionLimit, tItem.unit || review?.unit) : r.currentAction != null ? withUnit(fmt(r.currentAction), tItem?.unit || review?.unit) : "—") },
    { key: "deltaAlert", label: t("controlChart.review.deltaAlert"), numeric: true, render: ({ r }) => reviewDelta(r.proposedAlert, r.currentAlert) },
    { key: "deltaAction", label: t("controlChart.review.deltaAction"), numeric: true, render: ({ r }) => reviewDelta(r.proposedAction, r.currentAction) },
    { key: "cpk", label: "Cpk", numeric: true, render: ({ r }) => <ToneBadge tone={capabilityTone(r.cpk)} label={fmt(r.cpk)} /> },
    { key: "flagged", label: t("controlChart.review.flagged"), numeric: true, render: ({ r }) => <Box component="span" sx={{ color: r.flaggedPoints ? "error.main" : undefined }}>{r.flaggedPoints}</Box> }
  ];

  const percentileCaution = chart ? percentileWarning(chart) : null;
  const statRow = (label: string, value: string, hint?: string) => (
    <Stack direction="row" sx={{ py: 0.4, justifyContent: "space-between" }}>
      <Tooltip title={hint ?? ""} placement="left"><Typography sx={{ fontSize: 13, color: "text.secondary" }}>{label}</Typography></Tooltip>
      <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{value}</Typography>
    </Stack>
  );

  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "300px minmax(0, 1fr)" }, gap: 2, alignItems: "start", pb: 4 }}>
      {/* ---------------- Criteria ---------------- */}
      <Paper sx={{ p: 2.5, minWidth: 0 }}>
        <Box sx={{ mb: 2 }}><SectionTitle flush>{t("controlChart.criteria.title")}</SectionTitle></Box>
        {optionsFailed && <Alert severity="error" sx={{ mb: 2 }}>{t("controlChart.errors.loadOptions")}</Alert>}
        <Stack spacing={2}>
          <FormControl fullWidth size="small">
            <InputLabel id={`${uid}-category`}>{t("controlChart.criteria.sampleCategory")}</InputLabel>
            <Select labelId={`${uid}-category`} label={t("controlChart.criteria.sampleCategory")} value={criteria.category}
              onChange={(e) => setCriteria((c) => ({ ...c, category: e.target.value as SampleCategory, subjectName: "" }))}>
              {categoryOptions.map((c) => (
                <MenuItem key={c} value={c}>
                  {CATEGORY_KEYS.includes(c) ? t(`controlChart.categories.${c}`) : c}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl fullWidth size="small">
            <InputLabel id={`${uid}-test`}>{t("controlChart.criteria.test")}</InputLabel>
            <Select labelId={`${uid}-test`} label={t("controlChart.criteria.test")} value={criteria.testCode} onChange={(e) => set("testCode", e.target.value)}>
              {testCodes.map((tOpt) => <MenuItem key={tOpt.testCode} value={tOpt.testCode}>{tOpt.testDisplayName || tOpt.testCode}</MenuItem>)}
            </Select>
          </FormControl>
          {view !== "review" && (hasLocationHierarchy(criteria.category) ? (
            <LocationCascadeFilter category={criteria.category} subjectName={criteria.subjectName} autoSelect={false}
              onSubjectNameChange={(name) => set("subjectName", name)} />
          ) : (
            <FormControl fullWidth size="small">
              <InputLabel id={`${uid}-subject`}>{t("controlChart.criteria.productOrSubject")}</InputLabel>
              <Select labelId={`${uid}-subject`} label={t("controlChart.criteria.productOrSubject")} value={criteria.subjectName} onChange={(e) => set("subjectName", e.target.value)}>
                {subjectNames.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </Select>
            </FormControl>
          ))}
          <Stack spacing={2}>
            <DateField label={t("controlChart.criteria.from")} size="small" fullWidth value={criteria.fromDate} onChange={(v) => set("fromDate", v)} />
            <DateField label={t("controlChart.criteria.to")} size="small" fullWidth value={criteria.toDate} onChange={(v) => set("toDate", v)} />
          </Stack>
          <FormControlLabel control={<Checkbox size="small" checked={criteria.approvedOnly} onChange={(e) => set("approvedOnly", e.target.checked)} />}
            label={<Typography sx={{ fontSize: 13 }}>{t("controlChart.criteria.approvedOnly")}</Typography>} />

          {view !== "events" && (<>
          <SettingsSection title={t("controlChart.criteria.limitCalculation")} summary={limitsSummary}
            open={openSections.limits} onToggle={() => toggle("limits")}>
          <FormControl fullWidth size="small">
            <InputLabel id={`${uid}-method`}>{t("controlChart.criteria.method")}</InputLabel>
            <Select labelId={`${uid}-method`} label={t("controlChart.criteria.method")} value={settings.method} onChange={(e) => setS("method", e.target.value as LimitMethod)}>
              {METHOD_KEYS.map((m) => <MenuItem key={m} value={m}>{t(`controlChart.methods.${m}`)}</MenuItem>)}
            </Select>
          </FormControl>
          {settings.method === "Percentile" ? (
            <Stack direction="row" spacing={1}>{numberField("alertPercentile", t("controlChart.criteria.alertPercentile"))}{numberField("actionPercentile", t("controlChart.criteria.actionPercentile"))}</Stack>
          ) : (
            <Stack direction="row" spacing={1}>{numberField("alertK", t("controlChart.criteria.alertK"))}{numberField("actionK", t("controlChart.criteria.actionK"))}</Stack>
          )}
          <Stack direction="row" spacing={1}>
            <FormControl size="small" sx={{ flex: 1 }}>
              <InputLabel id={`${uid}-span`}>{t("controlChart.criteria.mrSpan")}</InputLabel>
              <Select labelId={`${uid}-span`} label={t("controlChart.criteria.mrSpan")} value={settings.movingRangeLength} onChange={(e) => setS("movingRangeLength", Number(e.target.value))}>
                {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <MenuItem key={n} value={n}>{n}{n === 2 ? t("controlChart.criteria.consecutiveSuffix") : ""}</MenuItem>)}
              </Select>
            </FormControl>
            {numberField("minimumPoints", t("controlChart.criteria.minPoints"))}
          </Stack>
          <FormControl fullWidth size="small">
            <InputLabel id={`${uid}-rounding`}>{t("controlChart.criteria.rounding")}</InputLabel>
            <Select labelId={`${uid}-rounding`} label={t("controlChart.criteria.rounding")} value={settings.rounding} onChange={(e) => setS("rounding", e.target.value as LimitRounding)}>
              {ROUNDING_KEYS.map((r) => <MenuItem key={r} value={r}>{t(`controlChart.rounding.${r}`)}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControlLabel
            control={<Checkbox size="small" checked={settings.excludeOutOfSpec} onChange={(e) => setS("excludeOutOfSpec", e.target.checked)} />}
            label={<Typography sx={{ fontSize: 13 }}>{t("controlChart.criteria.excludeOos")}</Typography>} />
          {view === "chart" && (
            <>
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("controlChart.criteria.estimateFrom")}</Typography>
              <Stack spacing={2}>
                <DateField label={t("controlChart.criteria.limitsFrom")} size="small" fullWidth value={criteria.calculationFrom} onChange={(v) => set("calculationFrom", v)} />
                <DateField label={t("controlChart.criteria.limitsTo")} size="small" fullWidth value={criteria.calculationTo} onChange={(v) => set("calculationTo", v)} />
              </Stack>
            </>
          )}
          </SettingsSection>

          <SettingsSection title={t("controlChart.sections.rules")} summary={rulesSummary}
            open={openSections.rules} onToggle={() => toggle("rules")}>
          <Box>
            {Object.keys(RULE_LABELS).map((n) => {
              const rule = Number(n);
              return (
                <FormControlLabel key={n} sx={{ display: "flex", mr: 0 }}
                  control={<Checkbox size="small" checked={settings.rules.includes(rule)}
                    onChange={(e) => setS("rules", e.target.checked ? [...settings.rules, rule].sort() : settings.rules.filter((r) => r !== rule))} />}
                  label={<Typography sx={{ fontSize: 12 }}>{n}: {t(`controlChart.rules.${n}`)}</Typography>} />
              );
            })}
          </Box>
          </SettingsSection>
          </>)}

          {view === "chart" && (
            <SettingsSection title={t("controlChart.sections.capability")} summary={capabilitySummary}
              open={openSections.capability} onToggle={() => toggle("capability")}>
              <FormControl fullWidth size="small">
                <InputLabel id={`${uid}-capability`}>{t("controlChart.criteria.capabilityLimits")}</InputLabel>
                <Select labelId={`${uid}-capability`} label={t("controlChart.criteria.capabilityLimits")} value={criteria.capabilityBasis} onChange={(e) => set("capabilityBasis", e.target.value as CapabilityBasis)}>
                  {BASIS_KEYS.map((b) => <MenuItem key={b} value={b}>{t(`controlChart.basis.${b}`)}</MenuItem>)}
                </Select>
              </FormControl>
              {criteria.capabilityBasis === "Custom" && (
                <Stack direction="row" spacing={1}>
                  <TextField size="small" type="number" label="LSL" value={criteria.customLsl} onChange={(e) => set("customLsl", e.target.value)} />
                  <TextField size="small" type="number" label="USL" value={criteria.customUsl} onChange={(e) => set("customUsl", e.target.value)} />
                </Stack>
              )}
            </SettingsSection>
          )}
        </Stack>
      </Paper>

      {/* ---------------- Results ---------------- */}
      <Box sx={{ minWidth: 0 }}>
        <Paper sx={{ px: 2, mb: 2, minWidth: 0, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <Tabs value={view} onChange={(_, v) => setView(v)} variant="scrollable" scrollButtons="auto" sx={{ maxWidth: "100%" }}>
            <Tab value="chart" label={t("controlChart.tabs.chart")} />
            <Tab value="review" label={t("controlChart.tabs.review")} />
            <Tab value="events" label={t("controlChart.tabs.events")} />
          </Tabs>
          <Stack direction="row" spacing={1} useFlexGap sx={{ py: 1, flexWrap: "wrap" }}>
            <Button size="small" variant="outlined" startIcon={<CompareArrowsIcon />}
              disabled={!criteria.category || !criteria.testCode} onClick={() => setCompareOpen(true)}>
              {t("controlChart.actions.compare")}
            </Button>
            <Button size="small" variant="outlined" startIcon={<ArticleIcon />} onClick={() => setReportOpen(true)}>
              {t("controlChart.actions.report", { count: reportItems.length })}
            </Button>
            <Tooltip describeChild title={t("controlChart.actions.resetTooltip")}>
              <Button size="small" color="inherit" startIcon={<RestartAltIcon />} onClick={() => (reportItems.length ? setResetAsked(true) : resetAll())}>{t("controlChart.actions.reset")}</Button>
            </Tooltip>
          </Stack>
        </Paper>

        {failure && (
          <LoadErrorAlert sx={{ mb: 2 }} onRetry={() => setReloadKey((k) => k + 1)}
            message={shownSource
              ? `${failure} ${t(shownSource.key === shownKey ? "controlChart.stale.previousLoad" : "controlChart.stale.previousSettings")}`
              : failure} />
        )}
        {(!criteria.category || !criteria.testCode) && <Alert severity="info">{t("controlChart.prompts.chooseCategoryAndTest")}</Alert>}
        {view === "chart" && criteria.category && criteria.testCode && !criteria.subjectName && <Alert severity="info">{t("controlChart.prompts.chooseSubject")}</Alert>}

        {view === "chart" && chart && criteria.subjectName && (
          <Stack spacing={2}>
            <Paper sx={{ p: 2 }}>
              <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} sx={{ mb: 1.5, alignItems: { md: "center" }, justifyContent: "space-between" }}>
                <Box>
                  <SectionTitle flush>{`${chart.testDisplayName} · ${chart.subjectName}`}</SectionTitle>
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t(`controlChart.chartKinds.${chartKind}.description`)}</Typography>
                </Box>
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
                  <FormControl size="small" sx={{ minWidth: { xs: 180, sm: 220 } }}>
                    <InputLabel id={`${uid}-chartType`}>{t("controlChart.actions.chartType")}</InputLabel>
                    <Select labelId={`${uid}-chartType`} label={t("controlChart.actions.chartType")} value={chartKind} onChange={(e) => setChartKind(e.target.value as ChartKind)}>
                      {CHART_KINDS.map((k) => <MenuItem key={k.value} value={k.value}>{t(`controlChart.chartKinds.${k.value}.label`)}</MenuItem>)}
                    </Select>
                  </FormControl>
                  <Tooltip title={t("controlChart.actions.addToReportTooltip")}><span>
                    <Button size="small" variant="contained" startIcon={<PostAddIcon />} disabled={!chart.points.length || !!offscreen} onClick={addChartToReport}>
                      {t("controlChart.actions.addToReport")}
                    </Button>
                  </span></Tooltip>
                  <Tooltip title={!chart.points.length ? t("controlChart.actions.downloadPngNoPoints") : t("controlChart.actions.downloadPngTooltip")}>
                    <Box component="span" sx={{ display: "inline-flex" }}>
                      <GatedAction action="downloadPng" notice={false} availability={blockedBy(!chart.points.length ? t("controlChart.actions.downloadPngNoPoints") : null)}>
                        <Button size="small" aria-label={t("controlChart.actions.downloadPngTooltip")} disabled={!!offscreen} onClick={exportPng}><ImageIcon fontSize="small" /></Button>
                      </GatedAction>
                    </Box>
                  </Tooltip>
                  <Tooltip title={t("controlChart.actions.downloadCsvTooltip")}><span><Button size="small" aria-label={t("controlChart.actions.downloadCsvTooltip")} disabled={downloading} onClick={exportPointsCsv}>{activeKey === "pointsCsv" ? <CircularProgress size={16} color="inherit" /> : <FileDownloadIcon fontSize="small" />}</Button></span></Tooltip>
                </Stack>
              </Stack>
              <Stack direction="row" sx={{ mb: 1, flexWrap: "wrap" }}>
                {([
                  ["showConfiguredLimits", t("controlChart.chartOptions.showConfiguredLimits")],
                  ["showLowerLimits", t("controlChart.chartOptions.showLowerLimits")],
                  ["showPercentiles", t("controlChart.chartOptions.showPercentiles")],
                  ["showRuleNumbers", t("controlChart.chartOptions.showRuleNumbers")],
                  ["showValueLabels", t("controlChart.chartOptions.showValueLabels")]
                ] as [keyof SpcChartOptions, string][]).map(([k, label]) => (
                  <FormControlLabel key={k} label={<Typography sx={{ fontSize: 12 }}>{label}</Typography>}
                    control={<Checkbox size="small" checked={options[k] ?? false} onChange={(e) => setOptions((o) => ({ ...o, [k]: e.target.checked }))} />} />
                ))}
              </Stack>
              {stats?.belowMinimumPoints && (
                <Alert severity="warning" sx={{ mb: 1 }}>
                  {t("controlChart.banners.belowMinPoints", { count: stats.count, minimum: (chartSource?.settings ?? settings).minimumPoints })}
                </Alert>
              )}
              {chart.points.length === 0 && !loading && (
                <Alert severity="info" sx={{ mb: 1 }}>
                  {t("controlChart.banners.noNumericResults")}
                </Alert>
              )}
              {chart.imputedPointCount > 0 && (
                <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 1 }}>
                  {t("controlChart.banners.imputedPoints", { count: chart.imputedPointCount })}
                </Typography>
              )}
              <Box sx={{ opacity: loading ? 0.5 : 1 }}>
                <Stack spacing={2}>
                  {plots.map((kind) => {
                    const name = t(`controlChart.chartKinds.${kind}.label`);
                    return (
                      <ChartWithTable key={kind} level={3} title={name} summary={chartSummary(kind, chart)}
                        chartLabel={t("controlChart.plotLabel", { chart: name, test: chart.testDisplayName, subject: chart.subjectName })}
                        table={<ChartValues kind={kind} result={chart} label={name} showPercentiles={options.showPercentiles} onOpenRecord={openRecord} />}>
                        <SpcChart kind={kind} result={chart} options={options} onPointClick={handlePointClick}
                          hideKey={chartKind === "imr"}
                          height={chartKind !== "imr" ? 400 : kind === "individuals" ? 340 : 240} />
                      </ChartWithTable>
                    );
                  })}
                  {chartKind === "imr" && chart.points.length > 0 && (
                    <ImrSharedKey result={chart} options={options} compact={isCompact} />
                  )}
                </Stack>
              </Box>
            </Paper>

            <Grid container spacing={2}>
              <Grid size={{ xs: 12, md: 4 }}>
                <Paper sx={{ p: 2, height: "100%" }}>
                  <SectionTitle level={3} flush>{t("controlChart.stats.title")}</SectionTitle>
                  {statRow(t("controlChart.stats.resultsN"), String(stats?.count ?? 0))}
                  {statRow(t("controlChart.stats.mean"), fmt(stats?.mean))}
                  {statRow(t("controlChart.stats.median"), fmt(stats?.median))}
                  {statRow(t("controlChart.stats.minMax"), `${fmt(stats?.min)} / ${fmt(stats?.max)}`)}
                  {statRow(
                    t("controlChart.stats.percentiles"),
                    `${fmt(stats?.referencePercentiles?.p95)} / ${fmt(stats?.referencePercentiles?.p99)}`,
                    t("controlChart.stats.percentilesHint")
                  )}
                  {percentileCaution && (
                    <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                      {t(percentileCaution.labelKey, { count: percentileCaution.count })}
                    </Typography>
                  )}
                  {statRow(t("controlChart.stats.sd"), fmt(stats?.standardDeviation), t("controlChart.stats.sdHint"))}
                  {statRow(t("controlChart.stats.sigmaWithin"), fmt(stats?.sigmaWithin), t("controlChart.stats.sigmaWithinHint"))}
                  {statRow("MR̄", fmt(stats?.movingRangeMean))}
                </Paper>
              </Grid>
              <Grid size={{ xs: 12, md: 4 }}>
                <Paper sx={{ p: 2, height: "100%" }}>
                  <SectionTitle level={3} flush>{t("controlChart.stats.proposedLimits", { summary: methodSummary(chartSource?.settings ?? settings, t) })}</SectionTitle>
                  {statRow(t("controlChart.stats.alert"), fmt(stats?.limits.alertUpper))}
                  {statRow(t("controlChart.stats.action"), fmt(stats?.limits.actionUpper))}
                  {statRow(t("controlChart.stats.currentAlertAction"), `${fmt(chart.currentLimits.alert)} / ${fmt(chart.currentLimits.action)}`)}
                  {statRow(t("controlChart.stats.specification"), chart.currentLimits.specUpper != null ? fmt(chart.currentLimits.specUpper) : "—")}
                  {statRow(t("controlChart.stats.pointsFlagged"), String(flaggedPoints.length))}
                  {canApply(chartSource) && (
                    <Box sx={{ mt: 1.5 }}>
                      {chart.limitTargets.length === 0 ? (
                        <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("controlChart.stats.noMatchingConfig")}</Typography>
                      ) : (
                        <Tooltip title={canManageLimits ? "" : t("controlChart.actions.needsManagePermission")}>
                          <Box component="span" sx={{ display: "block" }}>
                            <GatedAction action="apply" notice={false} availability={blockedBy(canManageLimits && chartStale ? staleReason : null)}>
                              <Button fullWidth variant="contained" size="small" startIcon={<PublishedWithChangesIcon />}
                                disabled={!canManageLimits || (!chartStale && stats?.limits.actionUpper == null)} onClick={openApplyFromChart}>
                                {t("controlChart.actions.applyToConfig")}
                              </Button>
                            </GatedAction>
                          </Box>
                        </Tooltip>
                      )}
                    </Box>
                  )}
                </Paper>
              </Grid>
              <Grid size={{ xs: 12, md: 4 }}>
                <Paper sx={{ p: 2, height: "100%" }}>
                  <SectionTitle level={3} flush>
                    {t("controlChart.stats.processCapability", {
                      lsl: cap?.lsl != null ? `LSL ${fmt(cap.lsl)} ` : "",
                      usl: cap?.usl != null ? `USL ${fmt(cap.usl)}` : t("controlChart.stats.noLimit")
                    })}
                  </SectionTitle>
                  <Stack direction="row" spacing={1} useFlexGap sx={{ mb: 1, flexWrap: "wrap" }}>
                    {(["cp", "cpk", "pp", "ppk"] as const).map((k) => {
                      const val = cap?.[k] ?? null;
                      const labelText = `${k === "cp" ? "Cp" : k === "cpk" ? "Cpk" : k === "pp" ? "Pp" : "Ppk"} ${fmt(val)}`;
                      return <ToneBadge key={k} tone={capabilityTone(val)} label={labelText} />;
                    })}
                  </Stack>
                  {statRow(t("controlChart.stats.cpuCpl"), `${fmt(cap?.cpu)} / ${fmt(cap?.cpl)}`)}
                  {statRow(t("controlChart.stats.observedOutside"), cap?.observedPercentOutside != null ? `${fmt(cap.observedPercentOutside)} %` : "—")}
                  {statRow(t("controlChart.stats.expectedOutside"), cap?.expectedPercentOutside != null ? `${fmt(cap.expectedPercentOutside, 3)} %` : "—")}
                  <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1 }}>
                    {t("controlChart.stats.capabilityNote")}
                  </Typography>
                </Paper>
              </Grid>
            </Grid>

            {flaggedPoints.length > 0 && (
              <Paper sx={{ p: 2 }}>
                <SectionTitle level={3} flush>{t("controlChart.flagged.title")}</SectionTitle>
                <DetailTable
                  label={t("controlChart.flagged.title")}
                  rows={flaggedPoints}
                  getRowId={(p) => p.recordId}
                  columns={[
                    { key: "date", label: t("controlChart.flagged.date"), render: (p) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatDateTimeWithTimeZone(p.date)}</Box> },
                    { key: "reference", label: t("controlChart.flagged.reference"), rowHeader: true, render: (p) => <RecordLink reference={p.referenceNumber} onOpen={() => handlePointClick(p)} /> },
                    { key: "result", label: t("controlChart.flagged.result"), numeric: true, render: (p) => p.reportedValue },
                    { key: "failedTests", label: t("controlChart.flagged.failedTests"), render: (p) => p.rules.map((r) => `${r}: ${t(`controlChart.rules.${r}`)}`).join("; ") }
                  ]}
                />
              </Paper>
            )}
          </Stack>
        )}

        {view === "review" && review && criteria.testCode && (
          <Paper sx={{ p: 2 }}>
            <Stack direction={{ xs: "column", md: "row" }} spacing={1} sx={{ mb: 1.5, justifyContent: "space-between" }}>
              <Box>
                <SectionTitle flush>
                  {`${review.testDisplayName} · ${CATEGORY_KEYS.includes(review.category) ? t(`controlChart.categories.${review.category}`) : review.category}`}
                </SectionTitle>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {t("controlChart.review.subtitle", {
                    summary: methodSummary(reviewSource?.settings ?? settings, t),
                    rounding: t(`controlChart.rounding.${(reviewSource?.settings ?? settings).rounding}`).toLowerCase()
                  })}
                </Typography>
              </Box>
              <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <FormControl size="small" sx={{ minWidth: 200 }}>
                  <InputLabel id={`${uid}-reportChartType`}>{t("controlChart.actions.reportChartType")}</InputLabel>
                  <Select labelId={`${uid}-reportChartType`} label={t("controlChart.actions.reportChartType")} value={chartKind} onChange={(e) => setChartKind(e.target.value as ChartKind)}>
                    {CHART_KINDS.map((k) => <MenuItem key={k.value} value={k.value}>{t(`controlChart.chartKinds.${k.value}.label`)}</MenuItem>)}
                  </Select>
                </FormControl>
                <GatedAction action="addAll" notice={false} availability={blockedBy(reviewStale ? staleReason : null)}>
                  <Button size="small" variant="outlined" startIcon={<LibraryAddIcon />}
                    disabled={!!batch || (!reviewStale && !review.rows.some((r) => r.count > 0))} onClick={addAllToReport}>
                    {batch ? t("controlChart.actions.addingProgress", { done: batch.done, total: batch.total }) : t("controlChart.actions.addAllToReport")}
                  </Button>
                </GatedAction>
                <Button size="small" startIcon={activeKey === "reviewCsv" ? <CircularProgress size={16} color="inherit" /> : <FileDownloadIcon />} disabled={downloading} onClick={exportReviewCsv}>CSV</Button>
                {canApply(reviewSource) && (
                  <Tooltip title={canManageLimits ? "" : t("controlChart.actions.needsManagePermission")}>
                    <span>
                      <GatedAction action="apply" notice={false} availability={blockedBy(canManageLimits && reviewStale ? staleReason : null)}>
                        <Button size="small" variant="contained" startIcon={<PublishedWithChangesIcon />}
                          disabled={!canManageLimits || (!reviewStale && selected.size === 0)} onClick={openApplyFromReview}>
                          {t("controlChart.actions.applySelected", { count: selected.size })}
                        </Button>
                      </GatedAction>
                    </span>
                  </Tooltip>
                )}
              </Stack>
            </Stack>
            <Box sx={{ opacity: loading ? 0.5 : 1 }}>
              <DetailTable label={t("controlChart.tabs.review")} rows={reviewEntries} getRowId={(e) => e.key} columns={reviewColumns} />
            </Box>
            <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1 }}>
              {t("controlChart.review.footnote")}
            </Typography>
          </Paper>
        )}

        {view === "events" && events && criteria.category && criteria.testCode && (
          <Paper sx={{ p: 2, opacity: loading ? 0.5 : 1 }}>
            <SectionTitle flush>
              {t("controlChart.events.title", { subject: criteria.subjectName || t("controlChart.events.allSubjects"), count: events.length })}
            </SectionTitle>
            <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 1.5 }}>
              {t("controlChart.events.subtitle")}
            </Typography>
            {events.length === 0 ? (
              <Alert severity="success">{t("controlChart.events.empty")}</Alert>
            ) : (
              <DetailTable
                label={t("controlChart.tabs.events")}
                rows={events}
                getRowId={(ev) => ev.id}
                columns={[
                  { key: "dateEntered", label: t("controlChart.events.dateEntered"), render: (ev) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatUtcDateTime(ev.resultEnteredAt)}</Box> },
                  { key: "reference", label: t("controlChart.events.reference"), rowHeader: true, render: (ev) => <RecordLink reference={ev.referenceNumber} onOpen={() => openRecord(ev.id)} /> },
                  { key: "itemLocation", label: t("controlChart.events.itemLocation"), render: (ev) => `${ev.subjectName}${ev.subjectDetail ? ` (${ev.subjectDetail})` : ""}` },
                  { key: "test", label: t("controlChart.events.test"), render: (ev) => ev.testDisplayName },
                  { key: "result", label: t("controlChart.events.result"), render: (ev) => <Box component="span" sx={{ color: theme.custom.status.detected.text, fontWeight: 700 }}>{ev.reportedValue}</Box> },
                  { key: "enteredBy", label: t("controlChart.events.enteredBy"), render: (ev) => ev.resultEnteredByName },
                  { key: "status", label: t("controlChart.events.status"), render: (ev) => <StatusBadge status={ev.approvalStatus} /> }
                ]}
              />
            )}
          </Paper>
        )}
      </Box>

      <ApplyLimitsDialog
        open={applying !== null}
        candidates={applying?.candidates ?? NO_CANDIDATES}
        basisSummary={basisSummary()}
        onCancel={() => setApplying(null)}
        onSubmit={submitApply}
        onApplied={onApplied}
      />
      <ConfirmationDialog
        open={resetAsked}
        destructive
        title={t("controlChart.reset.title")}
        message={t("controlChart.reset.message", { count: reportItems.length })}
        confirmText={t("controlChart.actions.reset")}
        onConfirm={resetAll}
        onCancel={() => setResetAsked(false)}
      />
      <RecordDetailDialog open={!!drillDown} record={drillDown} onClose={() => setDrillDown(null)} />
      <CompareDialog open={compareOpen} onClose={() => setCompareOpen(false)}
        initialMode={hasLocationHierarchy(criteria.category) ? "locations" : "products"}
        testCode={criteria.testCode} category={criteria.category}
        fromDate={criteria.fromDate ? `${criteria.fromDate}T00:00:00.000Z` : ""}
        toDate={criteria.toDate ? `${criteria.toDate}T23:59:59.999Z` : ""} />
      <ReportBuilderDrawer open={reportOpen} items={reportItems} onClose={() => setReportOpen(false)}
        onChange={setReportItems} onGenerate={generateReport} />
      {offscreen && (
        <Box ref={offscreenRef} key={offscreen.key} aria-hidden
          sx={{ position: "fixed", left: -20000, top: 0, width: CAPTURE_WIDTH, bgcolor: printTokens.white, fontFamily: printFontFamily, pointerEvents: "none" }}>
          <PinnedLightTheme>
            <ChartBody kind={offscreen.kind} result={offscreen.result} options={options} width={CAPTURE_WIDTH} />
          </PinnedLightTheme>
        </Box>
      )}
    </Box>
  );
}
