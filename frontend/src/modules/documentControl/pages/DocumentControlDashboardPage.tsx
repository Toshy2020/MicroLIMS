import { compactChipSx } from "../documentControlStyles";
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { getErrorMessage } from "../../../utils/errorMessage";
import { useFocusPageHeading } from "../../../hooks/useFocusHeading";
import {
  Box,
  Typography,
  Paper,
  Button,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  useTheme
} from "@mui/material";
import { KpiStrip } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import AddIcon from "@mui/icons-material/Add";
import LibraryBooksOutlinedIcon from "@mui/icons-material/LibraryBooksOutlined";
import CheckCircleOutlineOutlinedIcon from "@mui/icons-material/CheckCircleOutlineOutlined";
import EditNoteOutlinedIcon from "@mui/icons-material/EditNoteOutlined";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import PendingActionsOutlinedIcon from "@mui/icons-material/PendingActionsOutlined";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import HistoryOutlinedIcon from "@mui/icons-material/HistoryOutlined";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";

import { PageHeader } from "../../../components/PageHeader";
import { tableHeadSx } from "../../../theme";
import { StatusBadge } from "../../../components/StatusBadge";
import { documentMasterStatusLabel } from "../documentStatusDisplay";
import { documentControlService } from "../services/documentControlService";
import { RegisterDocumentDialog } from "../components/RegisterDocumentDialog";
import { ReassignmentsButton } from "../components/ReassignmentsButton";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { canQueryDocumentAudit } from "../../../routes/documentAuditAccess";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import type {
  DocumentMasterSummaryDto,
  DocumentAuditItemDto
} from "../types/documentControlTypes";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";

export function DocumentControlDashboardPage() {
  const { t } = useTranslation("documentControl");
  const theme = useTheme();
  const navigate = useNavigate();
  const { role, permissions } = useAuth();
  // Mirrors CanRegisterDocumentMasterAsync; the server check is the control.
  // Registration is permission-based on the server (CanRegisterDocumentMasterAsync).
  const canRegister = permissions.includes(PERMISSIONS.DOCUMENTS_REGISTER);
  const canViewAudit = canQueryDocumentAudit(role, permissions);

  const [libLoading, setLibLoading] = useState(true);
  const [libError, setLibError] = useState<{ err: unknown } | null>(null);
  const [libReloadKey, setLibReloadKey] = useState(0);

  const [auditLoading, setAuditLoading] = useState(canViewAudit);
  const [auditError, setAuditError] = useState<{ err: unknown } | null>(null);
  const [auditReloadKey, setAuditReloadKey] = useState(0);

  // Stats
  const [totalMasters, setTotalMasters] = useState(0);
  const [effectiveCount, setEffectiveCount] = useState(0);
  const [draftCount, setDraftCount] = useState(0);
  const [voidCount, setVoidCount] = useState(0);
  const [filesPendingCount, setFilesPendingCount] = useState(0);
  const [overdueCount, setOverdueCount] = useState(0);

  // Recent data
  const [recentDocs, setRecentDocs] = useState<DocumentMasterSummaryDto[]>([]);
  const [recentAudit, setRecentAudit] = useState<DocumentAuditItemDto[]>([]);

  const [registerOpen, setRegisterOpen] = useState(false);

  const readyKey = libLoading ? "loading" : libError !== null ? `error:${libReloadKey}` : `ready:${libReloadKey}`;
  const requestFocusHeading = useFocusPageHeading(readyKey);

  const retryLib = () => {
    requestFocusHeading();
    setLibReloadKey((k) => k + 1);
  };

  const retryAudit = () => setAuditReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    setLibLoading(true);
    setLibError(null);
    setRecentDocs([]);
    setTotalMasters(0);
    setEffectiveCount(0);
    setDraftCount(0);
    setVoidCount(0);
    setFilesPendingCount(0);
    setOverdueCount(0);

    documentControlService
      .getLibrary({ pageSize: 100, includeCancelledAndVoided: true })
      .then((libRes) => {
        if (cancelled) return;
        if (!libRes || !Array.isArray(libRes.items)) {
          setLibError({ err: new Error("Invalid library response") });
          return;
        }
        const items = libRes.items;
        const now = new Date();
        // FS-1a-173: cancelled and voided records are excluded by default from
        // the library, search results, counts and active work lists. This query
        // has to pass includeCancelledAndVoided so the Void KPI below can be
        // counted, so the work list must filter them back out itself.
        // Only Void is filterable here - Cancelled is a revision status and
        // DocumentMasterSummaryDto carries no revision status (see
        // documentStatusDisplay.ts), so a master whose newest revision is
        // Cancelled cannot be excluded client-side yet.
        setRecentDocs(items.filter((d) => d.recordStatus === "Active").slice(0, 5));

        setTotalMasters(libRes.totalCount);
        setEffectiveCount(items.filter((d) => d.currentEffectiveRevisionId != null && d.recordStatus === "Active").length);
        // Counts actual Drafts. This used to count every active master with no
        // effective revision, which lumped InReview, AwaitingApproval,
        // FutureEffective and Cancelled in with Draft and overstated the tile.
        setDraftCount(items.filter((d) => d.currentRevisionStatus === "Draft" && d.recordStatus === "Active").length);
        setVoidCount(items.filter((d) => d.recordStatus === "Void").length);
        setFilesPendingCount(items.filter((d) => !d.hasControlledPdf && d.recordStatus === "Active").length);
        setOverdueCount(items.filter((d) => d.currentEffectiveRevisionId != null && d.recordStatus === "Active" && d.nextReviewDate != null && new Date(d.nextReviewDate) < now).length);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLibError({ err });
      })
      .finally(() => {
        if (cancelled) return;
        setLibLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [libReloadKey]);

  useEffect(() => {
    if (!canViewAudit) {
      setAuditLoading(false);
      setAuditError(null);
      setRecentAudit([]);
      return;
    }

    let cancelled = false;
    setAuditLoading(true);
    setAuditError(null);
    setRecentAudit([]);

    documentControlService
      .searchAudit({ pageSize: 5 })
      .then((auditRes) => {
        if (cancelled) return;
        if (!auditRes || !Array.isArray(auditRes.items)) {
          setAuditError({ err: new Error("Invalid audit response") });
          return;
        }
        setRecentAudit(auditRes.items);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setAuditError({ err });
      })
      .finally(() => {
        if (cancelled) return;
        setAuditLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canViewAudit, auditReloadKey]);

  return (
    <Box sx={{ pb: 4 }}>
      {/* Header */}
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", mb: 3 }}>
        <PageHeader
          title={t("dashboard.title")}
          subtitle={t("dashboard.subtitle")}
        />
        <Box sx={{ display: "flex", gap: 1.5 }}>
          <ReassignmentsButton />
          <Button
            variant="outlined"
            color="primary"
            startIcon={<MenuBookOutlinedIcon />}
            onClick={() => navigate("/document-control/my-reading-list")}
          >
            {t("dashboard.myReadingList")}
          </Button>
          <Button
            variant="outlined"
            startIcon={<LibraryBooksOutlinedIcon />}
            onClick={() => navigate("/document-control/library")}
          >
            {t("dashboard.documentLibrary")}
          </Button>
          {canRegister && (
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => setRegisterOpen(true)}
            >
              {t("dashboard.registerDocument")}
            </Button>
          )}
        </Box>
      </Box>

      {!libLoading && libError !== null && (
        <LoadErrorAlert
          message={getErrorMessage(libError.err, t("dashboard.loadError"))}
          onRetry={retryLib}
          sx={{ mb: 3 }}
        />
      )}

      {/* KPI Cards */}
      {libError === null && (
      <KpiStrip
        loading={libLoading}
        columns={{ xs: 1, sm: 2, md: 3, lg: 6 }}
        tiles={[
          {
            id: "totalDocuments",
            label: t("dashboard.kpis.totalDocuments"),
            value: totalMasters,
            icon: <LibraryBooksOutlinedIcon />,
            to: "/document-control/library",
            footer: (
              <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                {t("dashboard.kpis.inSystemCatalog")}
              </Typography>
            )
          },
          {
            id: "effectiveRecords",
            label: t("dashboard.kpis.effectiveRecords"),
            value: effectiveCount,
            tone: "notDetected",
            icon: <CheckCircleOutlineOutlinedIcon />,
            to: "/document-control/library",
            footer: (
              <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                {t("dashboard.kpis.activeAndReleased")}
              </Typography>
            )
          },
          {
            id: "reviewOverdue",
            label: t("dashboard.kpis.reviewOverdue"),
            value: overdueCount,
            tone: "detected",
            icon: <WarningAmberOutlinedIcon />,
            to: "/document-control/library",
            footer: (
              <Typography
                component="span"
                variant="caption"
                sx={{ color: overdueCount > 0 ? theme.custom.status.detected.text : "text.secondary", display: "block" }}
              >
                {overdueCount > 0 ? t("dashboard.kpis.actionRequired") : t("dashboard.kpis.allCurrent")}
              </Typography>
            )
          },
          {
            id: "draftRevisions",
            label: t("dashboard.kpis.draftRevisions"),
            value: draftCount,
            tone: "info",
            icon: <EditNoteOutlinedIcon />,
            to: "/document-control/library",
            footer: (
              <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                {t("dashboard.kpis.pendingPublication")}
              </Typography>
            )
          },
          {
            id: "filePending",
            label: t("dashboard.kpis.filePending"),
            value: filesPendingCount,
            tone: "inconclusive",
            icon: <PendingActionsOutlinedIcon />,
            to: "/document-control/library",
            footer: (
              <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                {t("dashboard.kpis.noPdfAttached")}
              </Typography>
            )
          },
          {
            id: "voidedMasters",
            label: t("dashboard.kpis.voidedMasters"),
            value: voidCount,
            tone: "detected",
            icon: <BlockOutlinedIcon />,
            to: "/document-control/library",
            footer: (
              <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                {t("dashboard.kpis.retiredRecords")}
              </Typography>
            )
          }
        ]}
      />
      )}

      {/* Main Content: Recent Documents & Recent Audit Activity */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", lg: libError === null && !libLoading ? "7fr 5fr" : "1fr" }, gap: 3 }}>
        {/* Recent Documents Table */}
        {libError === null && !libLoading && (
        <Paper sx={{ p: 2.5 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t("dashboard.recentDocs.title")}
            </Typography>
            <Button
              size="small"
              endIcon={<ArrowForwardIcon />}
              onClick={() => navigate("/document-control/library")}
            >
              {t("dashboard.recentDocs.viewFullLibrary")}
            </Button>
          </Box>

          <TableContainer sx={{ maxHeight: { md: "calc(100vh - 240px)" } }}>
            <Table stickyHeader size="small">
              <TableHead sx={tableHeadSx(theme)}>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>{t("dashboard.recentDocs.columns.companyCode")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("dashboard.recentDocs.columns.title")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("dashboard.recentDocs.columns.type")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("dashboard.recentDocs.columns.status")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("dashboard.recentDocs.columns.files")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("dashboard.recentDocs.columns.date")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {recentDocs.map((doc) => (
                  <TableRow
                    key={doc.id}
                    hover
                    sx={{ cursor: "pointer" }}
                    onClick={() => navigate(`/document-control/documents/${doc.id}`)}
                  >
                    <TableCell sx={{ fontWeight: 700, color: "primary.main" }}>
                      {doc.companyDocumentCode}
                    </TableCell>
                    <TableCell sx={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {doc.title}
                    </TableCell>
                    <TableCell>
                      <Chip label={doc.documentTypeCode} size="small" variant="outlined" sx={compactChipSx} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={documentMasterStatusLabel(doc)} />
                    </TableCell>
                    <TableCell>
                      {doc.hasControlledPdf ? (
                        <Chip label={t("dashboard.recentDocs.pdfChip")} size="small" color="primary" sx={compactChipSx} />
                      ) : (
                        <Typography variant="caption" sx={{
                          color: "text.secondary"
                        }}>{t("common.none")}</Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        {new Date(doc.createdAt).toLocaleDateString()}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
                {recentDocs.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} align="center" sx={{ py: 3, color: "text.secondary" }}>
                      {t("dashboard.recentDocs.empty")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
        )}

        {/* Recent Audit Activity */}
        <Paper sx={{ p: 2.5 }} aria-busy={auditLoading ? true : undefined}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <HistoryOutlinedIcon color="primary" fontSize="small" />
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                {t("dashboard.recentAudit.title")}
              </Typography>
            </Box>
            {canViewAudit && (
              <Button
                size="small"
                endIcon={<ArrowForwardIcon />}
                onClick={() => navigate("/document-control/audit")}
              >
                {t("dashboard.recentAudit.allEvents")}
              </Button>
            )}
          </Box>

          <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
            {!canViewAudit ? (
              <Typography variant="caption" sx={{ color: "text.secondary", py: 3, textAlign: "center" }}>
                {t("dashboard.recentAudit.restricted")}
              </Typography>
            ) : auditLoading ? (
              <>
                <Skeleton variant="rounded" height={56} />
                <Skeleton variant="rounded" height={56} />
                <Skeleton variant="rounded" height={56} />
              </>
            ) : auditError !== null ? (
              <LoadErrorAlert
                message={getErrorMessage(auditError.err, t("dashboard.recentAudit.loadError"))}
                onRetry={retryAudit}
              />
            ) : (
              <>
                {recentAudit.map((log) => (
                  <Box
                    key={log.id}
                    sx={{
                      p: 1.5,
                      borderRadius: 1,
                      bgcolor: (t) => t.palette.mode === "dark" ? "action.hover" : "grey.50",
                      border: "1px solid",
                      borderColor: "divider",
                      display: "flex",
                      flexDirection: "column",
                      gap: 0.5
                    }}
                  >
                    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
                        {log.actionCode || log.action}
                      </Typography>
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        {formatDateTimeWithTimeZone(log.timestamp)}
                      </Typography>
                    </Box>
                    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        <Trans
                          i18nKey="dashboard.recentAudit.byUser"
                          ns="documentControl"
                          values={{ user: log.userName || t("common.system") }}
                          components={{ strong: <strong /> }}
                        />
                      </Typography>
                      <Chip label={log.actionCategory} size="small" variant="outlined" sx={compactChipSx} />
                    </Box>
                    {log.reason && (
                      <Typography variant="caption" sx={{ fontStyle: "italic", color: "text.secondary" }}>
                        "{log.reason}"
                      </Typography>
                    )}
                  </Box>
                ))}
                {recentAudit.length === 0 && (
                  <Typography
                    variant="caption"
                    sx={{
                      color: "text.secondary",
                      py: 3,
                      textAlign: "center"
                    }}>
                    {t("dashboard.recentAudit.empty")}
                  </Typography>
                )}
              </>
            )}
          </Box>
        </Paper>
      </Box>

      {/* Registration Modal */}
      <RegisterDocumentDialog
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        onSuccess={(created) => navigate(`/document-control/documents/${created.id}`)}
      />
    </Box>
  );
}


