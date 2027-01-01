import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Box,
  IconButton,
  InputAdornment,
  Link,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import SearchIcon from "@mui/icons-material/Search";
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { LabPage, RegisterTable } from "../../../components/lab";
import type { RegisterColumn, RegisterRowAction } from "../../../components/lab";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import { useTableState } from "../../../components/lab/table/useTableState";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { StatusBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { evaluationTypeLabel } from "../../../services/masterDataOptions";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage } from "../../../utils/errorMessage";
import { MediaStatusTabs, type StatusTabOption } from "../media/components/MediaStatusTabs";
import { MediaEvaluationService } from "./services/MediaEvaluationService";
import type { MediaEvaluationDetail, MediaEvaluationStatus } from "./types/mediaEvaluationTypes";

const TABLE_KEY = "labConfig.mediaEvaluations";
type EvalTabKey = "ALL" | MediaEvaluationStatus;
const EVAL_STATUSES: readonly MediaEvaluationStatus[] = ["Assigned", "InProgress", "Completed"];

export function MediaEvaluationPage() {
  const { t } = useTranslation("labConfig");
  const { permissions } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const tableState = useTableState(TABLE_KEY);

  // An address saved earlier as ?status=... is turned into the table's own filter once, in place.
  const [searchParams, setSearchParams] = useSearchParams();
  const oldStatus = searchParams.get("status");
  useEffect(() => {
    if (!oldStatus || !EVAL_STATUSES.includes(oldStatus as MediaEvaluationStatus)) return;
    const next = new URLSearchParams(searchParams);
    next.delete("status");
    next.set("f.status", oldStatus);
    setSearchParams(next, { replace: true, state: location.state });
  }, [oldStatus, searchParams, setSearchParams, location.state]);

  const canViewAudit = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const canPrepareMedia = permissions.includes(PERMISSIONS.MEDIA_PREPARE);

  const [evaluations, setEvaluations] = useState<MediaEvaluationDetail[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [auditEvalId, setAuditEvalId] = useState<number | null>(null);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const statusFilter = tableState.state.filters.status;
  const activeTab: EvalTabKey = EVAL_STATUSES.includes(statusFilter as MediaEvaluationStatus)
    ? (statusFilter as MediaEvaluationStatus)
    : "ALL";
  const search = tableState.state.search;

  const loadList = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const data = await MediaEvaluationService.getAll(undefined, controller.signal);
      if (controller.signal.aborted || seq !== requestSeqRef.current) return;
      setEvaluations(data ?? []);
      setHasLoaded(true);
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== requestSeqRef.current) return;
      setLoadError(getErrorMessage(err, t("mediaEvaluation.register.loadError")));
    } finally {
      if (!controller.signal.aborted && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [t]);

  useEffect(() => {
    void loadList();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadList]);

  const counts = useMemo(() => {
    let assigned = 0;
    let inProgress = 0;
    let completed = 0;
    for (const e of evaluations) {
      if (e.status === "Assigned") assigned++;
      else if (e.status === "InProgress") inProgress++;
      else if (e.status === "Completed") completed++;
    }
    return {
      ALL: evaluations.length,
      Assigned: assigned,
      InProgress: inProgress,
      Completed: completed
    };
  }, [evaluations]);

  const tabOptions = useMemo<StatusTabOption<EvalTabKey>[]>(
    () => [
      { key: "ALL", label: t("mediaEvaluation.register.statuses.all"), count: hasLoaded ? counts.ALL : null },
      ...EVAL_STATUSES.map((s) => ({
        key: s,
        label: t(`mediaEvaluation.register.statuses.${s}`),
        count: hasLoaded ? counts[s] : null
      }))
    ],
    [t, counts, hasLoaded]
  );

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluations.filter((e) => {
      if (activeTab !== "ALL" && e.status !== activeTab) return false;
      if (!q) return true;
      const lot = e.media?.lotNumber?.toLowerCase() ?? "";
      const mediaName = e.media?.material?.materialName?.toLowerCase() ?? "";
      return lot.includes(q) || mediaName.includes(q);
    });
  }, [evaluations, activeTab, search]);

  const fromState = `${location.pathname}${location.search}`;
  const openEvaluation = (ev: MediaEvaluationDetail) => {
    navigate(`/laboratory-configuration/media-evaluation/${ev.id}`, { state: { from: fromState } });
  };

  const columns: RegisterColumn<MediaEvaluationDetail>[] = [
    {
      key: "status",
      label: t("mediaEvaluation.register.columns.status"),
      sortable: true,
      sortValue: (e) => e.status,
      render: (e) => (
        <StatusBadge
          status={e.status}
          label={t(`mediaEvaluation.register.statuses.${e.status}`)}
        />
      )
    },
    {
      key: "lotNumber",
      label: t("mediaEvaluation.register.columns.lotNumber"),
      sortable: true,
      sortValue: (e) => e.media?.lotNumber ?? "",
      render: (e) => (
        <Link
          component={RouterLink}
          to={`/laboratory-configuration/media-evaluation/${e.id}`}
          state={{ from: fromState }}
          onClick={(evt) => evt.stopPropagation()}
          sx={{
            fontFamily: monospaceFontFamily,
            fontWeight: 700,
            fontSize: 13,
            color: "primary.main",
            textDecoration: "underline",
            "&:hover": { textDecorationThickness: 2 }
          }}
        >
          {e.media?.lotNumber ?? `#${e.id}`}
        </Link>
      )
    },
    {
      key: "media",
      label: t("mediaEvaluation.register.columns.media"),
      sortable: true,
      sortValue: (e) => e.media?.material?.materialName ?? "",
      render: (e) => (
        <Typography sx={{ fontSize: 13, color: "text.primary" }}>
          {e.media?.material?.materialName ?? "—"}
        </Typography>
      )
    },
    {
      key: "evaluationType",
      label: t("mediaEvaluation.register.columns.evaluationType"),
      sortable: true,
      sortValue: (e) => e.evaluationType,
      render: (e) => (
        <Typography sx={{ fontSize: 13, color: "text.primary" }}>
          {evaluationTypeLabel(e.evaluationType)}
        </Typography>
      )
    },
    {
      key: "outcome",
      label: t("mediaEvaluation.register.columns.outcome"),
      sortable: true,
      sortValue: (e) => e.outcome ?? "",
      render: (e) => (e.outcome ? <StatusBadge status={e.outcome} /> : "—")
    }
  ];

  const rowActions = (e: MediaEvaluationDetail): RegisterRowAction[] => {
    const actions: RegisterRowAction[] = [
      {
        label: t("mediaEvaluation.register.actions.openEvaluation"),
        onClick: () => openEvaluation(e)
      }
    ];
    if (canPrepareMedia && e.mediaId) {
      actions.push({
        label: t("mediaEvaluation.register.actions.openMediaLot"),
        onClick: () => navigate(`/laboratory-configuration/media/${e.mediaId}`, { state: { from: fromState } })
      });
    }
    if (canViewAudit) {
      actions.push({
        label: t("mediaEvaluation.register.actions.history"),
        onClick: () => setAuditEvalId(e.id)
      });
    }
    return actions;
  };

  // Phone cards as in the approved picture: status and menu, lot, evaluation type, media, outcome.
  const renderPhoneCard = (e: MediaEvaluationDetail, menuButton: ReactNode) => (
    <Stack spacing={1}>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
        {columns[0].render?.(e)}
        {menuButton}
      </Box>
      <Box>{columns[1].render?.(e)}</Box>
      <Typography sx={{ fontSize: 13.5, fontWeight: 700 }}>{evaluationTypeLabel(e.evaluationType)}</Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 2, rowGap: 0.75, alignItems: "center" }}>
        <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("mediaEvaluation.register.columns.media")}</Typography>
        {columns[2].render?.(e)}
        <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{t("mediaEvaluation.register.columns.outcome")}</Typography>
        <Box sx={{ fontSize: 13 }}>{columns[4].render?.(e)}</Box>
      </Box>
    </Stack>
  );

  const initialLoading = loading && !hasLoaded;
  const isFiltered = Boolean(search.trim() || activeTab !== "ALL");

  return (
    <>
      <LabPage
        title={t("mediaEvaluation.register.pageTitle")}
        subtitle={t("mediaEvaluation.register.pageSubtitle")}
      >
        <Stack spacing={2}>
          {loadError && <LoadErrorAlert message={loadError} onRetry={() => void loadList()} />}

          <MediaStatusTabs
            options={tabOptions}
            value={activeTab}
            onChange={(next) => tableState.setFilter("status", next === "ALL" ? null : next)}
            ariaLabel={t("mediaEvaluation.register.statusTabsAriaLabel")}
            selectAriaLabel={t("mediaEvaluation.register.statusAriaLabel")}
          />

          <Paper variant="outlined" sx={{ borderRadius: 2.5, p: { xs: 1.5, sm: 2 } }}>
            <Stack spacing={2}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
                <TextField
                  size="small"
                  value={search}
                  onChange={(e) => tableState.setSearch(e.target.value)}
                  placeholder={t("mediaEvaluation.register.searchPlaceholder")}
                  sx={{ minWidth: isPhone ? 0 : 240, flex: isPhone ? 1 : undefined }}
                  slotProps={{
                    input: {
                      "aria-label": t("mediaEvaluation.register.searchPlaceholder"),
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon fontSize="small" color="action" />
                        </InputAdornment>
                      ),
                      sx: { minHeight: isPhone ? 44 : 36 }
                    }
                  }}
                />
                {!isPhone && (
                  <Typography
                    component="span"
                    aria-live="polite"
                    sx={{ fontSize: 13, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}
                  >
                    {t("mediaEvaluation.register.resultCount", { count: visibleRows.length })}
                  </Typography>
                )}
                <Tooltip title={t("mediaEvaluation.register.refreshAriaLabel")}>
                  <span>
                    <IconButton
                      aria-label={t("mediaEvaluation.register.refreshAriaLabel")}
                      onClick={() => void loadList()}
                      disabled={loading}
                      sx={{ minWidth: isPhone ? 44 : 32, minHeight: isPhone ? 44 : 32 }}
                    >
                      <RefreshIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                {!isPhone && (
                  <Box sx={{ ml: "auto" }}>
                    <TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} bare />
                  </Box>
                )}
              </Box>

              {(hasLoaded || !loadError) && <RegisterTable
                tableKey={TABLE_KEY}
                tableState={tableState}
                renderPhoneCard={renderPhoneCard}
                columns={columns}
                rows={visibleRows}
                getRowId={(e) => e.id}
                loading={initialLoading}
                onRowClick={openEvaluation}
                rowActions={rowActions}
                empty={
                  isFiltered
                    ? {
                        title: t("mediaEvaluation.register.emptyFilteredTitle"),
                        description: t("mediaEvaluation.register.emptyFilteredDesc")
                      }
                    : {
                        title: t("mediaEvaluation.register.emptyTitle"),
                        description: t("mediaEvaluation.register.emptyDesc")
                      }
                }
              />}
            </Stack>
          </Paper>
        </Stack>
      </LabPage>

      <AuditHistoryDialog
        open={Boolean(auditEvalId)}
        entityName="MediaEvaluation"
        entityId={auditEvalId}
        recordName={evaluations.find((e) => e.id === auditEvalId)?.media?.lotNumber}
        onClose={() => setAuditEvalId(null)}
      />
    </>
  );
}
