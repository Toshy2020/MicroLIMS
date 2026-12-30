import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box, Button, Paper, Stack, Tab, Tabs, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { LabPage, PartialOutageBanner } from "../../../components/lab";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import { useTableState } from "../../../components/lab/table/useTableState";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useTranslation } from "../../../i18n";
import { ifMatch } from "../../../services/apiClient";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { getErrorMessage } from "../../../utils/errorMessage";
import { positiveInt } from "../../retention/pageAddress";
import { ApprovedMediaListPage } from "../../inventory/approvedLists/ApprovedMediaListPage";
import type { MaterialItem } from "../../inventory/materials/types/materialTypes";
import type { MediaLot } from "../mediaEvaluation/types/mediaEvaluationTypes";
import { MediaDecisionSignatureDialog } from "./components/MediaDecisionSignatureDialog";
import { usePersistedTab } from "../../../hooks/usePersistedTab";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { MediaLotFilterBar } from "./components/MediaLotFilterBar";
import { MediaLotRegisterTable } from "./components/MediaLotRegisterTable";
import { MediaStatusTabs, type StatusTabOption } from "./components/MediaStatusTabs";
import { MediaPreparationDialog } from "./dialogs/MediaPreparationDialog";
import type { FreshDecision } from "./mediaDecisionConflict";
import type { PreparedHandoff } from "./preparedHandoff";
import { computeMediaCounts, lifecycleOf, MEDIA_STATUS_FILTERS, type MediaStatusFilter } from "./mediaLifecycle";
import { MediaPreparationService } from "./services/MediaPreparationService";

const TABLE_KEY = "labConfig.mediaLots";
// ?tab= belongs to the page, not to the table: the table must not report it as a filter it could not apply.
const TABLE_OPTIONS = { ignoreParams: ["tab"] };
const PAGE_TABS = ["lots", "approved"] as const;
type PageTab = (typeof PAGE_TABS)[number];
type StatusTabKey = "ALL" | MediaStatusFilter;
type FreshLots = { lots: MediaLot[]; awaitingIds: Set<number> };

function textFilter(filters: Record<string, string | string[]>, name: string): string {
  const value = filters[name];
  return typeof value === "string" ? value : "";
}

export function MediaPage() {
  const { t } = useTranslation("labConfig");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Only a real id is a deep link; "abc", "0" or "-1" open the register as usual.
  const legacyId = positiveInt(searchParams.get("mediaId") ?? "");

  const [tab, setTab] = usePersistedTab("media", PAGE_TABS, "tab");
  const [lots, setLots] = useState<MediaLot[]>([]);
  const [hasLoadedLots, setHasLoadedLots] = useState(false);
  const [lotsError, setLotsError] = useState<string | null>(null);
  const [awaitingApprovalIds, setAwaitingApprovalIds] = useState<Set<number>>(new Set());
  const [awaitingKnown, setAwaitingKnown] = useState(false);
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [failedParts, setFailedParts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Legacy ?mediaId=<id> deep-link redirects to the new record page.
  useEffect(() => {
    if (legacyId === undefined) return;
    const params = new URLSearchParams(searchParams);
    params.delete("mediaId");
    const qs = params.toString();
    navigate(`/laboratory-configuration/media/${legacyId}`, {
      replace: true,
      state: { from: `/laboratory-configuration/media${qs ? `?${qs}` : ""}` }
    });
  }, [legacyId, navigate, searchParams]);

  // Resolves with the lots and the approval queue, or null when either could not be read.
  const loadData = useCallback(async (): Promise<FreshLots | null> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoading(true);
    setLotsError(null);

    try {
      const [lotsData, awaitingRes, materialsRes] = await Promise.all([
        MediaPreparationService.getAll(controller.signal),
        MediaPreparationService.getAwaitingApproval(controller.signal)
          .then((data) => ({ ok: true as const, data: data ?? [] }))
          .catch(() => ({ ok: false as const, data: [] as Array<{ id: number }> })),
        masterDataOptions
          .getMaterials("DehydratedMedia")
          .then((data) => ({ ok: true as const, data: (data ?? []) as MaterialItem[] }))
          .catch(() => ({ ok: false as const, data: [] as MaterialItem[] }))
      ]);

      if (controller.signal.aborted || seq !== requestSeqRef.current) return null;

      setLots(lotsData ?? []);
      setHasLoadedLots(true);

      const failures: string[] = [];
      if (awaitingRes.ok) {
        setAwaitingApprovalIds(new Set(awaitingRes.data.map((m) => m.id)));
        setAwaitingKnown(true);
      } else {
        setAwaitingKnown(false);
        failures.push(t("media.lotsRegister.partialOutage.awaitingQueue"));
      }

      if (materialsRes.ok) {
        setMaterials(materialsRes.data);
      } else {
        failures.push(t("media.lotsRegister.partialOutage.materials"));
      }

      setFailedParts(failures);
      return awaitingRes.ok
        ? { lots: lotsData ?? [], awaitingIds: new Set(awaitingRes.data.map((m) => m.id)) }
        : null;
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== requestSeqRef.current) return null;
      setLotsError(getErrorMessage(err, t("media.page.loadError")));
      return null;
    } finally {
      if (!controller.signal.aborted && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [t]);

  useEffect(() => {
    if (legacyId !== undefined) return;
    void loadData();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadData, legacyId]);

  if (legacyId !== undefined) {
    return null;
  }

  const tabs = (
    <Tabs
      value={tab}
      onChange={(_, v: PageTab) => setTab(v)}
      sx={{ borderBottom: 1, borderColor: "divider" }}
    >
      <Tab value="lots" label={t("media.lotsRegister.tabs.lots")} />
      <Tab value="approved" label={t("media.lotsRegister.tabs.approved")} />
    </Tabs>
  );

  if (tab === "approved") {
    return (
      <Stack spacing={2}>
        {/* The same title and tabs as on the lots tab, left out of the printed register. */}
        <Box className="no-print">
          <LabPage title={t("media.lotsRegister.pageTitle")}>{tabs}</LabPage>
        </Box>
        <Box>
          <ApprovedMediaListPage embedded />
        </Box>
      </Stack>
    );
  }

  return (
    <MediaLotsContent
      topTabs={tabs}
      lots={lots}
      hasLoadedLots={hasLoadedLots}
      lotsError={lotsError}
      awaitingApprovalIds={awaitingApprovalIds}
      awaitingKnown={awaitingKnown}
      materials={materials}
      failedParts={failedParts}
      loading={loading}
      message={message}
      onDismissMessage={() => setMessage(null)}
      onMessage={setMessage}
      onReload={loadData}
    />
  );
}

interface MediaLotsContentProps {
  topTabs: React.ReactNode;
  lots: MediaLot[];
  hasLoadedLots: boolean;
  lotsError: string | null;
  awaitingApprovalIds: Set<number>;
  awaitingKnown: boolean;
  materials: MaterialItem[];
  failedParts: string[];
  loading: boolean;
  message: { text: string; ok: boolean } | null;
  onDismissMessage: () => void;
  onMessage: (msg: { text: string; ok: boolean } | null) => void;
  onReload: () => Promise<FreshLots | null>;
}

function MediaLotsContent({
  topTabs,
  lots,
  hasLoadedLots,
  lotsError,
  awaitingApprovalIds,
  awaitingKnown,
  materials,
  failedParts,
  loading,
  message,
  onDismissMessage,
  onMessage,
  onReload
}: MediaLotsContentProps) {
  const { t } = useTranslation("labConfig");
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));

  const [prepDialogOpen, setPrepDialogOpen] = useState(false);
  const [auditLotId, setAuditLotId] = useState<number | null>(null);
  // Each opening of the signature window has its own number: a late answer for another one changes nothing.
  const openingRef = useRef(0);
  const [pendingDecision, setPendingDecision] = useState<{
    opening: number;
    lot: MediaLot;
    approved: boolean;
    version: number | undefined;
    anchor?: HTMLElement;
  } | null>(null);
  const [decisionComment, setDecisionComment] = useState("");
  const meaning = useSignatureMeaning(pendingDecision ? (pendingDecision.approved ? "Approved" : "Rejected:Media") : null);

  const tableState = useTableState(TABLE_KEY, undefined, TABLE_OPTIONS);
  const { setFilter, setSearch, applyState } = tableState;
  const search = tableState.state.search;
  const selectedMaterialId = textFilter(tableState.state.filters, "materialId");
  const selectedStatus = textFilter(tableState.state.filters, "status");
  const activeTab: StatusTabKey = MEDIA_STATUS_FILTERS.includes(selectedStatus as MediaStatusFilter)
    ? (selectedStatus as MediaStatusFilter)
    : "ALL";

  const handleStatusTabChange = (next: StatusTabKey) => {
    setFilter("status", next === "ALL" ? null : next);
  };

  const handleMaterialChange = (materialId: string) => {
    setFilter("materialId", materialId || null);
  };

  const handleResetFilters = () => {
    applyState(
      { filters: {}, search: "", sort: tableState.state.sort, pageSize: tableState.state.pageSize },
      tableState.viewId
    );
  };

  const counts = useMemo(
    () => computeMediaCounts(lots, awaitingApprovalIds, awaitingKnown),
    [lots, awaitingApprovalIds, awaitingKnown]
  );

  const tabOptions = useMemo<StatusTabOption<StatusTabKey>[]>(
    () => [
      { key: "ALL", label: t("media.lotsRegister.statuses.all"), count: hasLoadedLots ? counts.all : null },
      ...MEDIA_STATUS_FILTERS.map((key) => ({
        key,
        label: t(`media.lotsRegister.statuses.${key}`),
        count: hasLoadedLots ? counts[key] : null
      }))
    ],
    [t, counts, hasLoadedLots]
  );

  const visibleLots = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lots.filter((lot) => {
      if (q) {
        const matchesLot = lot.lotNumber?.toLowerCase().includes(q);
        const matchesMaterial = lot.material?.materialName?.toLowerCase().includes(q);
        const matchesBatch = lot.material?.batchNumber?.toLowerCase().includes(q);
        if (!matchesLot && !matchesMaterial && !matchesBatch) return false;
      }
      if (selectedMaterialId && String(lot.materialId) !== selectedMaterialId) {
        return false;
      }
      if (activeTab !== "ALL") {
        const lifecycle = lifecycleOf(lot, awaitingApprovalIds);
        if (!awaitingKnown && (activeTab === "Pending Evaluation" || activeTab === "Awaiting Approval")) {
          return false;
        }
        if (lifecycle !== activeTab) return false;
      }
      return true;
    });
  }, [lots, search, selectedMaterialId, activeTab, awaitingApprovalIds, awaitingKnown]);

  const fromState = `${location.pathname}${location.search}`;
  const openLotRecord = (lot: MediaLot) => {
    navigate(`/laboratory-configuration/media/${lot.id}`, { state: { from: fromState } });
  };

  const handleViewPrintableRecord = (lotId: number) => {
    window.open(`/media/${lotId}/report`, "_blank", "noopener");
  };

  const confirmDecision = async (password: string) => {
    if (!pendingDecision) return;
    const trimmedComment = decisionComment.trim();
    const config = pendingDecision.version != null ? ifMatch(pendingDecision.version) : undefined;
    await MediaPreparationService.decideRelease(
      pendingDecision.lot.id,
      password,
      pendingDecision.approved,
      trimmedComment ? trimmedComment : undefined,
      config
    );
    onMessage({
      text: pendingDecision.approved
        ? t("media.page.releaseSuccess", { lotNumber: pendingDecision.lot.lotNumber })
        : t("media.page.rejectSuccess", { lotNumber: pendingDecision.lot.lotNumber }),
      ok: pendingDecision.approved
    });
    const anchor = pendingDecision.anchor;
    setPendingDecision(null);
    setDecisionComment("");
    await onReload();
    anchor?.focus();
  };

  const reloadForDecision = async (): Promise<FreshDecision | null> => {
    const lotId = pendingDecision?.lot.id;
    const opening = pendingDecision?.opening;
    const data = await onReload();
    const fresh = data?.lots.find((l) => l.id === lotId);
    if (!data || !fresh) return null;
    setPendingDecision((p) => (p && p.opening === opening ? { ...p, lot: fresh } : p));
    return { version: fresh.version, awaiting: fresh.approvalStatus === "PendingReview" && data.awaitingIds.has(fresh.id) };
  };

  // The new lot's record page shows the message and offers the label: this page is gone by then.
  const handlePrepSuccess = async (newLot: MediaLot) => {
    const text = t("media.page.prepareSuccess", { lotNumber: newLot?.lotNumber ?? "" });
    if (!newLot?.id) {
      onMessage({ text, ok: true });
      await onReload();
      return;
    }
    const prepared: PreparedHandoff = {
      message: text,
      print: newLot.lotNumber
        ? {
            entityType: "MediaLot",
            entityId: newLot.id,
            code: newLot.lotNumber,
            displayName: newLot.material?.materialName ?? t("media.page.mediaLotLabel")
          }
        : undefined
    };
    navigate(`/laboratory-configuration/media/${newLot.id}`, { state: { from: fromState, prepared } });
  };

  const initialLoading = loading && !hasLoadedLots;
  const hasActiveFilters = Boolean(search || selectedMaterialId || activeTab !== "ALL");
  const isDirty = Boolean(pendingDecision && decisionComment.trim().length > 0);

  return (
    <>
      <DraftGuard dirty={isDirty} guardSearch={false} />
      <LabPage
        title={t("media.lotsRegister.pageTitle")}
        actions={
          <Button
            variant="contained"
            color="primary"
            startIcon={<AddIcon />}
            fullWidth={isPhone}
            onClick={() => setPrepDialogOpen(true)}
            sx={{ whiteSpace: "nowrap", minHeight: isPhone ? 44 : 36, fontWeight: 700 }}
          >
            {t("media.lotsRegister.prepareButton")}
          </Button>
        }
      >
        <Stack spacing={2}>
          {topTabs}

          {failedParts.length > 0 && (
            <PartialOutageBanner sources={failedParts} onRetry={() => void onReload()} />
          )}

          {lotsError && (
            <LoadErrorAlert message={lotsError} onRetry={() => void onReload()} />
          )}

          {message && (
            <Alert severity={message.ok ? "success" : "error"} onClose={onDismissMessage}>
              {message.text}
            </Alert>
          )}

          <MediaStatusTabs
            options={tabOptions}
            value={activeTab}
            onChange={handleStatusTabChange}
            ariaLabel={t("media.lotsRegister.statusTabsAriaLabel")}
            selectAriaLabel={t("media.lotsRegister.statusAriaLabel")}
            unknownCountText={t("media.lotsRegister.countsUnknown")}
          />

          <Paper variant="outlined" sx={{ borderRadius: 2.5, p: { xs: 1.5, sm: 2 } }}>
            <Stack spacing={2}>
              <MediaLotFilterBar
                search={search}
                onSearchChange={setSearch}
                selectedMaterialId={selectedMaterialId}
                onMaterialChange={handleMaterialChange}
                materials={materials}
                onResetFilters={handleResetFilters}
                hasActiveFilters={hasActiveFilters}
                resultCount={visibleLots.length}
                onRefresh={() => void onReload()}
                refreshing={loading}
                toolbarEnd={!isPhone ? <TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} /> : undefined}
              />

              {(hasLoadedLots || !lotsError) && <MediaLotRegisterTable
                lots={visibleLots}
                awaitingApprovalIds={awaitingApprovalIds}
                awaitingKnown={awaitingKnown}
                fromState={fromState}
                loading={initialLoading}
                isFiltered={hasActiveFilters}
                tableKey={TABLE_KEY}
                tableState={tableState}
                onOpenLot={openLotRecord}
                onViewPrintableRecord={handleViewPrintableRecord}
                onViewAuditHistory={(lotId) => setAuditLotId(lotId)}
                onRequestReleaseDecision={(lot, approved, anchor) => {
                  setDecisionComment("");
                  setPendingDecision({ opening: ++openingRef.current, lot, approved, version: lot.version, anchor });
                }}
              />}

              {hasLoadedLots && visibleLots.length > 0 && (
                <Box>
                  <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
                    {t("media.lotsRegister.showingOf", { shown: visibleLots.length, total: lots.length })}
                  </Typography>
                </Box>
              )}
            </Stack>
          </Paper>
        </Stack>
      </LabPage>

      <MediaPreparationDialog
        open={prepDialogOpen}
        onClose={() => setPrepDialogOpen(false)}
        onSuccess={handlePrepSuccess}
      />

      <AuditHistoryDialog
        open={Boolean(auditLotId)}
        entityName="Media"
        entityId={auditLotId}
        recordName={lots.find((lot) => lot.id === auditLotId)?.lotNumber}
        onClose={() => setAuditLotId(null)}
      />

      {pendingDecision && (
        <MediaDecisionSignatureDialog
          key={pendingDecision.opening}
          lot={pendingDecision.lot}
          approved={pendingDecision.approved}
          meaningText={meaning.text ?? ""}
          comment={decisionComment}
          onCommentChange={setDecisionComment}
          onCancel={() => {
            const anchor = pendingDecision.anchor;
            setPendingDecision(null);
            setDecisionComment("");
            anchor?.focus();
          }}
          onConfirm={confirmDecision}
          onReload={reloadForDecision}
          onVersion={(version) =>
            setPendingDecision((p) => (p && p.opening === pendingDecision.opening ? { ...p, version } : p))
          }
        />
      )}
    </>
  );
}
