import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FocusEvent } from "react";
import { Alert, Box, Button, CircularProgress, InputAdornment, Skeleton, Stack, Tab, Tabs, TextField, Typography } from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Trans } from "react-i18next";
import { useHasPermission } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { Ltr } from "../../components/Ltr";
import type { SummaryTile } from "../../components/configHierarchy/SummaryTiles";
import { EmptyState, KpiStrip, LabPage, PartialOutageBanner } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatDateTimeWithTimeZone, formatUtcDateTime } from "../../utils/formatDate";
import { useMyLabs } from "../../hooks/useMyLabs";
import { MyWorkGroup } from "./components/MyWorkGroup";
import { useMyWork } from "./hooks/useMyWork";
import type { MyWorkItem, MyWorkUrgency } from "./myWorkTypes";
import { ManualCorrectionTasks, type CorrectionTasksState } from "../erp/ManualCorrectionTasks";
import { myWorkService } from "./services/myWorkService";

const FILTERABLE_URGENCIES: ReadonlySet<string> = new Set<MyWorkUrgency>([
  "Overdue",
  "Now",
  "Today",
  "Later"
]);

const LAB_TABS = ["MICRO", "FP"] as const;
// The server returns at most this many rows per group (MyWorkService.GroupCap).
const GROUP_CAP = 50;

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap"
} as const;

function formatLastUpdated(serverTimeUtc: string, timeZoneId: string): string {
  try {
    return formatDateTimeWithTimeZone(serverTimeUtc, { timeZone: timeZoneId });
  } catch {
    return formatUtcDateTime(serverTimeUtc);
  }
}

const MY_WORK_EMPTY_REDIRECT_KEY = "microlims_mywork_empty_redirected";

function hasRedirectedToDashboard(): boolean {
  try {
    return sessionStorage.getItem(MY_WORK_EMPTY_REDIRECT_KEY) === "1";
  } catch {
    return false;
  }
}

function markRedirectedToDashboard(): void {
  try {
    sessionStorage.setItem(MY_WORK_EMPTY_REDIRECT_KEY, "1");
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export function MyWorkPage() {
  const canCloseErpTasks = useHasPermission(PERMISSIONS.ERP_APPROVE_CORRECTION);
  const canReadErpTasks = useHasPermission(PERMISSIONS.ERP_MONITOR);
  const showErpTasks = canCloseErpTasks && canReadErpTasks;
  const { t } = useTranslation("myWork");
  const navigate = useNavigate();
  const hasDashboardPermission = useHasPermission([
    PERMISSIONS.DASHBOARDS_LAB_OVERVIEW,
    PERMISSIONS.DASHBOARDS_REVIEW
  ]);
  const [searchParams, setSearchParams] = useSearchParams();
  const urgencyParam = searchParams.get("urgency");
  const urgencyFilter: MyWorkUrgency | null =
    urgencyParam && FILTERABLE_URGENCIES.has(urgencyParam) ? (urgencyParam as MyWorkUrgency) : null;
  const searchQuery = searchParams.get("q") ?? "";

  const { codes, loading: labsLoading } = useMyLabs();
  const userLabs = LAB_TABS.filter((code) => codes.includes(code));
  const worksInBoth = userLabs.length > 1;
  const requestedLab = LAB_TABS.find((code) => code === searchParams.get("lab")?.toUpperCase());
  const lab = worksInBoth ? requestedLab : undefined;

  // A laboratory in the address waits until the user's laboratories are known.
  const { data, loading, refreshing, error, reload } = useMyWork(lab, !(requestedLab && !worksInBoth && labsLoading));

  const [tasksState, setTasksState] = useState<CorrectionTasksState>("unknown");
  const [tasksRefresh, setTasksRefresh] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const refreshButtonRef = useRef<HTMLButtonElement | null>(null);
  const queueRef = useRef<HTMLDivElement | null>(null);
  const focusQueue = useCallback(() => queueRef.current?.focus(), []);
  const erpState: CorrectionTasksState = showErpTasks ? tasksState : "empty";

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<MyWorkItem | null>(null);
  const [releasing, setReleasing] = useState(false);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const focusedRowRef = useRef<{ key: string; element: HTMLElement } | null>(null);
  // After Take or Release the row moves to another group (new key) or leaves, so focus follows the test
  // order instead of the row key. It is applied once the refreshed list has arrived and, for Release,
  // once the confirmation dialog has finished closing (a modal pulls focus back while it is open).
  const pendingFocusRef = useRef<{ testOrderId: number; dataBefore: typeof data; ready: boolean } | null>(null);
  const releaseDialogOpenRef = useRef(false);

  const applyPendingFocus = useCallback((current: typeof data) => {
    const pending = pendingFocusRef.current;
    if (!pending?.ready || releaseDialogOpenRef.current || current === pending.dataBefore) return;
    // No list yet (still loading): wait for it.
    if (!current) return;
    pendingFocusRef.current = null;
    const container = listContainerRef.current;
    const queue = queueRef.current;
    const active = document.activeElement;
    // Only when the user has not gone elsewhere in the meantime.
    // The closing confirmation still holds focus at this point, so it does not count as elsewhere.
    const elsewhere = active && active !== document.body && !queue?.contains(active) && !active.closest('[role="alertdialog"]');
    if (elsewhere) return;
    // The last row can leave with the list itself: the queue box takes the focus then.
    const row = container?.querySelector<HTMLElement>(`[data-test-order-id="${pending.testOrderId}"]`);
    const target = row?.querySelector<HTMLElement>("button:not([disabled])") ?? row?.querySelector<HTMLElement>("a") ?? container ?? queue;
    target?.focus();
  }, []);

  const handleFocusCapture = (e: FocusEvent<HTMLDivElement>) => {
    const element = e.target as HTMLElement;
    const key = element.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey;
    focusedRowRef.current = key ? { key, element } : null;
  };

  // Once the user goes elsewhere (focus or pointer outside the list), a refresh has nothing to restore.
  useEffect(() => {
    const forget = (e: Event) => {
      if (listContainerRef.current?.contains(e.target as Node)) return;
      focusedRowRef.current = null;
      if (queueRef.current?.contains(e.target as Node)) return;
      // The release confirmation sits outside the list and is part of the action.
      if (!releaseDialogOpenRef.current) pendingFocusRef.current = null;
    };
    document.addEventListener("focusin", forget);
    document.addEventListener("pointerdown", forget);
    return () => {
      document.removeEventListener("focusin", forget);
      document.removeEventListener("pointerdown", forget);
    };
  }, []);

  useEffect(() => {
    if (pendingFocusRef.current?.ready) {
      applyPendingFocus(data);
      return;
    }
    // A refresh never moves focus. It only puts it back when the focused row was re-mounted or has left,
    // which leaves focus on the page body.
    const focused = focusedRowRef.current;
    const container = listContainerRef.current;
    const active = document.activeElement;
    if (!data || !focused || !container || (active && active !== document.body)) return;
    if (focused.element.isConnected) {
      focused.element.focus();
      return;
    }
    const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(focused.key)
      : focused.key.replace(/"/g, '\\"');
    const row = container.querySelector<HTMLElement>(`[data-row-key="${escaped}"]`);
    (row?.querySelector<HTMLElement>("a, button") ?? container).focus();
  }, [data, applyPendingFocus]);

  // A failed reload brings no new list to move to.
  useEffect(() => {
    if (error && pendingFocusRef.current?.ready) pendingFocusRef.current = null;
  }, [error]);

  const setFilterParams = (nextUrgency: MyWorkUrgency | null, nextQuery: string) => {
    const next = new URLSearchParams(searchParams);
    if (nextUrgency) {
      next.set("urgency", nextUrgency);
    } else {
      next.delete("urgency");
    }
    if (nextQuery) {
      next.set("q", nextQuery);
    } else {
      next.delete("q");
    }
    setSearchParams(next, { replace: true });
  };

  const toggleUrgency = (u: MyWorkUrgency) => {
    setFilterParams(urgencyFilter === u ? null : u, searchQuery);
  };

  const clearFilters = () => {
    setFilterParams(null, "");
  };

  const counts = useMemo(() => {
    const groups = data?.groups ?? [];
    let total = 0;
    let overdue = 0;
    let now = 0;
    let today = 0;
    for (const g of groups) {
      total += g.count;
      for (const item of g.items) {
        // A locked item (Segregation of Duties) is listed but is not work the user can act on: the server leaves
        // it out of the group count, so it stays out of the urgency tiles too.
        if (item.locked) continue;
        if (item.urgency === "Overdue") overdue += 1;
        else if (item.urgency === "Now") now += 1;
        else if (item.urgency === "Today") today += 1;
      }
    }
    return { total, overdue, now, today };
  }, [data]);

  const filteredGroups = useMemo(() => {
    const groups = data?.groups ?? [];
    const q = searchQuery.trim().toLowerCase();
    return groups
      .map((g) => {
        const items = g.items.filter((item) => {
          if (urgencyFilter && item.urgency !== urgencyFilter) return false;
          if (q && !item.identifier.toLowerCase().includes(q) && !item.title.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });
        return { ...g, items };
      })
      .filter((g) => g.items.length > 0);
  }, [data, urgencyFilter, searchQuery]);

  const visibleItemCount = useMemo(
    () => filteredGroups.reduce((acc, g) => acc + g.items.length, 0),
    [filteredGroups]
  );
  const visibleLockedCount = useMemo(
    () => filteredGroups.reduce((acc, g) => acc + g.items.filter((item) => item.locked).length, 0),
    [filteredGroups]
  );

  // Work that could not be read means an empty list proves nothing.
  const partial = (data?.unavailableSources.length ?? 0) > 0;
  // Nothing was read for this view: no counts to show.
  const unavailable = Boolean(error) && !data;

  const tiles: SummaryTile[] = [
    {
      // The shared tile does not call its "all" id a filter.
      id: "all",
      label: t("allWork"),
      value: counts.total,
      onClick: () => setFilterParams(null, searchQuery),
      active: urgencyFilter === null
    },
    {
      label: t("urgency.Overdue"),
      value: counts.overdue,
      tone: counts.overdue > 0 ? "detected" : undefined,
      onClick: () => toggleUrgency("Overdue"),
      active: urgencyFilter === "Overdue"
    },
    {
      label: t("urgency.Now"),
      value: counts.now,
      tone: counts.now > 0 ? "purple" : undefined,
      onClick: () => toggleUrgency("Now"),
      active: urgencyFilter === "Now"
    },
    {
      label: t("urgency.Today"),
      value: counts.today,
      tone: counts.today > 0 ? "action" : undefined,
      onClick: () => toggleUrgency("Today"),
      active: urgencyFilter === "Today"
    }
  ];
  const shownTiles: SummaryTile[] = unavailable
    ? tiles.map((tile) => ({ id: tile.id, label: tile.label, value: "—" }))
    : tiles;

  const handleTake = async (item: MyWorkItem) => {
    const testOrderId = item.target.testOrderId;
    if (testOrderId == null) return;
    setBusyKey(item.key);
    pendingFocusRef.current = { testOrderId, dataBefore: data, ready: false };
    try {
      await myWorkService.take(testOrderId);
      if (pendingFocusRef.current) pendingFocusRef.current.ready = true;
      toast.success(
        <Trans i18nKey="toast.taken" ns="myWork" values={{ identifier: item.identifier }} components={{ ltr: <Ltr>{null}</Ltr> }} />
      );
      void reload();
    } catch (err: unknown) {
      pendingFocusRef.current = null;
      toast.error(getErrorMessage(err, t("toast.takeFailed")));
    } finally {
      setBusyKey(null);
    }
  };

  const handleReleaseClick = (item: MyWorkItem) => {
    releaseDialogOpenRef.current = true;
    setReleaseTarget(item);
  };

  const confirmRelease = async () => {
    const target = releaseTarget;
    const testOrderId = target?.target.testOrderId;
    if (!target || testOrderId == null) return;
    setReleasing(true);
    pendingFocusRef.current = { testOrderId, dataBefore: data, ready: false };
    try {
      await myWorkService.release(testOrderId);
      if (pendingFocusRef.current) pendingFocusRef.current.ready = true;
      toast.success(
        <Trans i18nKey="toast.released" ns="myWork" values={{ identifier: target.identifier }} components={{ ltr: <Ltr>{null}</Ltr> }} />
      );
      setReleaseTarget(null);
      void reload();
    } catch (err: unknown) {
      pendingFocusRef.current = null;
      toast.error(getErrorMessage(err, t("toast.releaseFailed")));
    } finally {
      setReleasing(false);
    }
  };

  const hasNonEmptyServerGroups = (data?.groups ?? []).some((g) => g.items.length > 0);


  // The announcement is spoken once; a later background read starts from silence.
  useEffect(() => {
    if (refreshing) setAnnouncement("");
  }, [refreshing]);

  useEffect(() => {
    // Never redirect while anything is unknown or failed, or while one laboratory's view is what is empty.
    if (loading || error || data === null || hasNonEmptyServerGroups || lab || partial || erpState !== "empty") return;
    if (!hasDashboardPermission || hasRedirectedToDashboard()) return;
    markRedirectedToDashboard();
    navigate("/dashboard", { replace: true });
  }, [loading, error, data, hasNonEmptyServerGroups, hasDashboardPermission, navigate, lab, erpState, partial]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setAnnouncement("");
    setTasksRefresh((n) => n + 1);
    if (await reload()) setAnnouncement(t("refreshDone"));
  };

  // The stale-list warning goes away when its Retry succeeds; focus then moves to Refresh.
  const staleRetryRef = useRef(false);
  const retryStale = () => {
    staleRetryRef.current = true;
    void reload();
  };
  useEffect(() => {
    if (error || !staleRetryRef.current) return;
    staleRetryRef.current = false;
    if (!document.activeElement || document.activeElement === document.body) refreshButtonRef.current?.focus();
  }, [error]);

  const selectLab = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next === "all") params.delete("lab");
    else params.set("lab", next);
    setSearchParams(params, { replace: true });
  };

  const truncated = (data?.groups ?? []).some((g) => g.hasMore);
  const lastUpdated = data ? formatLastUpdated(data.serverTimeUtc, data.timeZoneId) : null;

  return (
    <LabPage
      title={t("title")}
      subtitle={t("subtitle")}
      actions={
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
          {lastUpdated && (
            <Typography variant="caption" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>
              {t("lastUpdated", { time: lastUpdated })}
            </Typography>
          )}
          {/* Busy, not disabled: disabling a focused button would drop focus. */}
          <Button
            component={Link}
            to="/signature-requests"
            variant="outlined"
            sx={{ textTransform: "none", fontWeight: 600 }}
          >
            {t("allSignatureRequests")}
          </Button>
          <Button
            ref={refreshButtonRef}
            variant="outlined"
            onClick={() => void handleRefresh()}
            disabled={loading}
            aria-busy={refreshing || undefined}
            aria-disabled={refreshing || undefined}
            startIcon={refreshing ? <CircularProgress size={16} color="inherit" aria-hidden /> : <RefreshIcon />}
            sx={{ textTransform: "none", fontWeight: 600 }}
          >
            {t("refresh")}
          </Button>
        </Stack>
      }
      kpis={
        <Stack spacing={1.5} data-tour="my-work-summary">
          {worksInBoth && (
            <Tabs
              value={lab ?? "all"}
              onChange={(_, next: string) => selectLab(next)}
              aria-label={t("tabs.label")}
              variant="scrollable"
              allowScrollButtonsMobile
              sx={{ borderBottom: 1, borderColor: "divider" }}
            >
              {["all", ...userLabs].map((code) => (
                <Tab key={code} value={code} id={`my-work-tab-${code}`} aria-controls="my-work-panel" label={t(`tabs.${code}`)} />
              ))}
            </Tabs>
          )}
          {Boolean(error) && data && (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" size="small" onClick={retryStale} sx={{ textTransform: "none", fontWeight: 600 }}>
                  {t("retry")}
                </Button>
              }
            >
              {t("stale", { time: lastUpdated })}
            </Alert>
          )}
          <PartialOutageBanner
            sources={(data?.unavailableSources ?? []).map((key) => t(`sources.${key}`, { defaultValue: key }))}
            onRetry={() => void reload()}
          />
          <KpiStrip tiles={shownTiles} loading={loading} loadingLabel={null} />
          {truncated && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {t("truncatedNote", { cap: GROUP_CAP })}
            </Typography>
          )}
        </Stack>
      }
      filters={
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "center" }, justifyContent: "space-between" }}>
          <TextField
            size="small"
            label={t("searchLabel")}
            value={searchQuery}
            onChange={(e) => setFilterParams(urgencyFilter, e.target.value)}
            sx={{ minWidth: { xs: "100%", sm: 280 } }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                )
              }
            }}
          />
          <Typography
            variant="body2"
            role="status"
            aria-live="polite"
            sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}
          >
            {loading ? (
              t("loading")
            ) : unavailable ? null : (
              <Trans
                i18nKey="itemsShown"
                ns="myWork"
                count={visibleItemCount}
                values={{ count: visibleItemCount }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
            )}
            {!loading && visibleLockedCount > 0 && (
              <>
                {" · "}
                <Trans
                  i18nKey="lockedShown"
                  ns="myWork"
                  values={{ count: visibleLockedCount }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              </>
            )}
          </Typography>
          <Box aria-live="polite" aria-atomic="true" sx={visuallyHidden}>{announcement}</Box>
        </Stack>
      }
    >
      <Box
        ref={queueRef}
        tabIndex={-1}
        data-tour="my-work-queue"
        id="my-work-panel"
        role={worksInBoth ? "tabpanel" : "region"}
        aria-labelledby={worksInBoth ? `my-work-tab-${lab ?? "all"}` : undefined}
        aria-label={worksInBoth ? undefined : t("queueLabel")}
      >
        {loading ? (
          <Stack spacing={2} data-testid="my-work-loading">
            <Skeleton variant="rounded" height={120} />
            <Skeleton variant="rounded" height={120} />
          </Stack>
        ) : error && !data ? (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={() => void reload()} sx={{ textTransform: "none", fontWeight: 600 }}>
                {t("retry")}
              </Button>
            }
          >
            {getErrorMessage(error, t("loadFailed"))}
          </Alert>
        ) : !hasNonEmptyServerGroups && partial ? (
          <EmptyState title={t("partialEmpty.title")} description={t("partialEmpty.description")} />
        ) : !hasNonEmptyServerGroups && erpState !== "empty" ? (
          <EmptyState
            title={t("queueEmpty.title")}
            description={t(`queueEmpty.${erpState}`)}
          />
        ) : !hasNonEmptyServerGroups ? (
          <EmptyState
            title={t(lab ? "empty.labTitle" : "empty.title")}
            description={lab ? t("empty.labDescription", { lab: t(`tabs.${lab}`) }) : t("empty.description")}
            action={
              <Button component={Link} to="/dashboard" variant="contained" sx={{ textTransform: "none", fontWeight: 600 }}>
                {t("empty.goDashboard")}
              </Button>
            }
          />
        ) : filteredGroups.length === 0 ? (
          <EmptyState
            title={t("noMatches.title")}
            description={t("noMatches.description")}
            action={
              <Button variant="outlined" onClick={clearFilters} sx={{ textTransform: "none", fontWeight: 600 }}>
                {t("noMatches.clearFilters")}
              </Button>
            }
          />
        ) : (
          <Box ref={listContainerRef} tabIndex={-1} onFocusCapture={handleFocusCapture}>
            <Stack spacing={2}>
              {filteredGroups.map((group) => (
                <MyWorkGroup
                  key={group.key}
                  group={group}
                  timeZoneId={data?.timeZoneId ?? "UTC"}
                  onTake={handleTake}
                  onRelease={handleReleaseClick}
                  busyKey={busyKey}
                  lab={lab}
                  userLabs={worksInBoth ? userLabs : undefined}
                />
              ))}
            </Stack>
          </Box>
        )}
      </Box>
      {showErpTasks && (
        <ManualCorrectionTasks refreshToken={tasksRefresh} onStateChange={setTasksState} onSectionRemoved={focusQueue} />
      )}

      <ConfirmationDialog
        open={releaseTarget !== null}
        destructive
        title={t("release.title")}
        message={
          releaseTarget ? (
            <Trans
              i18nKey="release.message"
              ns="myWork"
              values={{ identifier: releaseTarget.identifier, title: releaseTarget.title }}
              components={{ ltr: <Ltr>{null}</Ltr> }}
            />
          ) : (
            ""
          )
        }
        confirmText={t("release.confirm")}
        cancelText={t("release.cancel")}
        loading={releasing}
        onConfirm={confirmRelease}
        onCancel={() => {
          if (!releasing) setReleaseTarget(null);
        }}
        onClosed={() => {
          releaseDialogOpenRef.current = false;
          applyPendingFocus(data);
        }}
      />
    </LabPage>
  );
}
