import { useState, useEffect } from "react";
import { useNavigate, Link as RouterLink } from "react-router-dom";
import { Box, Button, Chip, Link, Menu, MenuItem, Paper, Stack, Typography, useMediaQuery, useTheme, Skeleton } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import MenuBookOutlinedIcon from "@mui/icons-material/MenuBookOutlined";
import LibraryBooksOutlinedIcon from "@mui/icons-material/LibraryBooksOutlined";

import { useTranslation } from "../../../i18n";
import { getErrorMessage } from "../../../utils/errorMessage";
import { useFocusPageHeading } from "../../../hooks/useFocusHeading";
import { KpiStrip, LabPage, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { SectionTitle } from "../../../components/SectionTitle";
import { StatusBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { canQueryDocumentAudit } from "../../../routes/documentAuditAccess";
import { monospaceFontFamily } from "../../../theme/palette";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { documentControlService } from "../services/documentControlService";
import { RegisterDocumentDialog } from "../components/RegisterDocumentDialog";
import { ReassignmentsButton } from "../components/ReassignmentsButton";
import { AuditChanges } from "../components/AuditChanges";
import { actionText, categoryText, recordTypeText } from "../auditWords";
import { DashboardTasksCard } from "../components/DashboardTasksCard";
import { libraryStatus } from "../documentDisplay";
import type {
  DocumentAuditItemDto,
  DocumentLibraryCounts,
  DocumentMasterSummaryDto
} from "../types/documentControlTypes";

const PHONE_TARGET = { minHeight: { xs: 44, sm: 36 } } as const;

interface Tile {
  id: string;
  labelKey: string;
  noteKey: string;
  count: keyof DocumentLibraryCounts;
  view: string;
  tone?: "notDetected" | "detected" | "info" | "inconclusive";
}

// Each number is the server's count over every document; "Open list" shows the same set.
const TILES: Tile[] = [
  { id: "totalDocuments", labelKey: "dashboard.kpis.totalDocuments", noteKey: "dashboard.kpis.withoutVoid", count: "all", view: "" },
  { id: "effectiveRecords", labelKey: "dashboard.kpis.effectiveRecords", noteKey: "dashboard.kpis.activeAndReleased", count: "effective", view: "Effective", tone: "notDetected" },
  { id: "reviewOverdue", labelKey: "dashboard.kpis.reviewOverdue", noteKey: "dashboard.kpis.actionRequired", count: "reviewOverdue", view: "ReviewOverdue", tone: "detected" },
  { id: "draftRevisions", labelKey: "dashboard.kpis.draftRevisions", noteKey: "dashboard.kpis.pendingPublication", count: "draft", view: "Draft", tone: "info" },
  { id: "filePending", labelKey: "dashboard.kpis.filePending", noteKey: "dashboard.kpis.noPdfAttached", count: "noPdf", view: "NoPdf", tone: "inconclusive" },
  { id: "voidedMasters", labelKey: "dashboard.kpis.voidedMasters", noteKey: "dashboard.kpis.retiredRecords", count: "void", view: "Void", tone: "detected" }
];

const listAddress = (view: string) => (view ? `/document-control/library?f.view=${view}` : "/document-control/library");

export function DocumentControlDashboardPage() {
  const { t } = useTranslation("documentControl");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const { role, permissions } = useAuth();
  // Mirrors CanRegisterDocumentMasterAsync; the server check is the control.
  const canRegister = permissions.includes(PERMISSIONS.DOCUMENTS_REGISTER);
  const canViewAudit = canQueryDocumentAudit(role, permissions);

  const [libLoading, setLibLoading] = useState(true);
  const [libError, setLibError] = useState<{ err: unknown } | null>(null);
  const [libReloadKey, setLibReloadKey] = useState(0);
  const [counts, setCounts] = useState<DocumentLibraryCounts | null>(null);
  const [recentDocs, setRecentDocs] = useState<DocumentMasterSummaryDto[]>([]);

  const [auditLoading, setAuditLoading] = useState(canViewAudit);
  const [auditError, setAuditError] = useState<{ err: unknown } | null>(null);
  const [auditReloadKey, setAuditReloadKey] = useState(0);
  const [recentAudit, setRecentAudit] = useState<DocumentAuditItemDto[]>([]);

  const [registerOpen, setRegisterOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  const readyKey = libLoading ? "loading" : libError !== null ? `error:${libReloadKey}` : `ready:${libReloadKey}`;
  const requestFocusHeading = useFocusPageHeading(readyKey);

  const retryLib = () => {
    requestFocusHeading();
    setLibReloadKey((k) => k + 1);
  };

  useEffect(() => {
    let cancelled = false;
    setLibLoading(true);
    setLibError(null);
    setRecentDocs([]);
    setCounts(null);

    documentControlService
      .getLibrary({ page: 1, pageSize: 5, sortBy: "createdAt", sortDir: "desc" })
      .then((res) => {
        if (cancelled) return;
        if (!res || !Array.isArray(res.items) || !res.counts) {
          setLibError({ err: new Error("Invalid library response") });
          return;
        }
        setRecentDocs(res.items);
        setCounts(res.counts);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLibError({ err });
      })
      .finally(() => {
        if (!cancelled) setLibLoading(false);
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
      .then((res) => {
        if (cancelled) return;
        if (!res || !Array.isArray(res.items)) {
          setAuditError({ err: new Error("Invalid audit response") });
          return;
        }
        setRecentAudit(res.items);
      })
      .catch((err: unknown) => {
        if (!cancelled) setAuditError({ err });
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canViewAudit, auditReloadKey]);

  const codeLink = (doc: DocumentMasterSummaryDto) => (
    <Link
      component={RouterLink}
      to={`/document-control/documents/${doc.id}`}
      sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 } }}
    >
      {doc.companyDocumentCode}
    </Link>
  );

  const docColumns: RegisterColumn<DocumentMasterSummaryDto>[] = [
    { key: "companyDocumentCode", label: t("dashboard.recentDocs.columns.companyCode"), render: codeLink },
    { key: "title", label: t("dashboard.recentDocs.columns.title") },
    { key: "documentTypeCode", label: t("dashboard.recentDocs.columns.type") },
    { key: "status", label: t("dashboard.recentDocs.columns.status"), render: (doc) => <StatusBadge status={libraryStatus(doc, t).status} /> },
    {
      key: "files",
      label: t("dashboard.recentDocs.columns.files"),
      render: (doc) =>
        [doc.hasControlledPdf ? t("library.files.pdf") : null, doc.hasSourceFile ? t("dashboard.recentDocs.word") : null]
          .filter(Boolean)
          .join(" · ") || t("common.none")
    },
    { key: "createdAt", label: t("dashboard.recentDocs.columns.date"), render: (doc) => formatLabCalendarDate(doc.createdAt) }
  ];

  const recordText = (log: DocumentAuditItemDto) =>
    [log.documentCode, log.revisionNumber ? t("common.rev", { number: log.revisionNumber }) : null].filter(Boolean).join(" · ");

  const auditColumns: RegisterColumn<DocumentAuditItemDto>[] = [
    { key: "timestamp", label: t("dashboard.recentAudit.columns.time"), render: (log) => formatUtcDateTime(log.timestamp) },
    { key: "userName", label: t("dashboard.recentAudit.columns.user"), render: (log) => log.userName || t("common.system") },
    {
      key: "documentCode",
      label: t("dashboard.recentAudit.columns.record"),
      render: (log) => (
        <Box>
          <Typography variant="body2" sx={{ fontFamily: monospaceFontFamily }}>{recordText(log) || "—"}</Typography>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>{recordTypeText(log.entityName || log.recordType, t)}</Typography>
        </Box>
      )
    },
    {
      key: "action",
      label: t("dashboard.recentAudit.columns.action"),
      render: (log) => (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{actionText(log, t)}</Typography>
          {log.actionCategory && <Chip label={categoryText(log.actionCategory, t)} size="small" variant="outlined" />}
        </Box>
      )
    },
    { key: "reason", label: t("dashboard.recentAudit.columns.reason"), render: (log) => log.reason || "—" },
    {
      key: "changes",
      label: t("dashboard.recentAudit.columns.changes"),
      render: (log) => <AuditChanges changes={log.changes} />
    }
  ];

  const tiles = TILES.map((tile) => ({ ...tile, label: t(tile.labelKey), value: counts?.[tile.count] ?? 0 }));
  const overdueNote = (tile: (typeof tiles)[number]) =>
    tile.id === "reviewOverdue" && tile.value === 0 ? t("dashboard.kpis.allCurrent") : t(tile.noteKey);

  const libraryButton = { label: t("dashboard.documentLibrary"), to: "/document-control/library" };
  const readingButton = { label: t("dashboard.myReadingList"), to: "/document-control/my-reading-list" };

  return (
    <LabPage
      title={t("dashboard.title")}
      subtitle={t("dashboard.subtitle")}
      actions={
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
          <ReassignmentsButton />
          {isPhone ? (
            <>
              <Button variant="outlined" aria-haspopup="menu" onClick={(e) => setMenuAnchor(e.currentTarget)} sx={PHONE_TARGET}>
                {t("dashboard.more")}
              </Button>
              <Menu anchorEl={menuAnchor} open={menuAnchor !== null} onClose={() => setMenuAnchor(null)}>
                {[readingButton, libraryButton].map((item) => (
                  <MenuItem key={item.to} component={RouterLink} to={item.to} sx={{ minHeight: 44 }}>{item.label}</MenuItem>
                ))}
              </Menu>
            </>
          ) : (
            <>
              <Button variant="outlined" startIcon={<MenuBookOutlinedIcon />} onClick={() => navigate(readingButton.to)}>
                {readingButton.label}
              </Button>
              <Button variant="outlined" startIcon={<LibraryBooksOutlinedIcon />} onClick={() => navigate(libraryButton.to)}>
                {libraryButton.label}
              </Button>
            </>
          )}
          {canRegister && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setRegisterOpen(true)} sx={PHONE_TARGET}>
              {t("dashboard.registerDocument")}
            </Button>
          )}
        </Stack>
      }
    >
      <DashboardTasksCard />

      {!libLoading && libError !== null && (
        <LoadErrorAlert message={getErrorMessage(libError.err, t("dashboard.loadError"))} onRetry={retryLib} sx={{ mb: 3 }} />
      )}

      {libError === null && !isPhone && (
        <KpiStrip
          loading={libLoading}
          columns={{ xs: 1, sm: 2, md: 3, lg: 6 }}
          tiles={tiles.map((tile) => ({
            id: tile.id,
            label: tile.label,
            value: tile.value,
            tone: tile.tone,
            to: listAddress(tile.view),
            footer: (
              // The link words on their own line, so the arrow never wraps away from them.
              <Typography component="span" variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                {overdueNote(tile)}
                <Box component="span" sx={{ display: "block", whiteSpace: "nowrap" }}>{t("dashboard.kpis.openList")}</Box>
              </Typography>
            )
          }))}
        />
      )}

      {libError === null && isPhone && libLoading && (
        <Paper component="section" aria-label={t("dashboard.numbers")} aria-busy="true" sx={{ p: 2, mb: 3 }}>
          <SectionTitle flush>{t("dashboard.numbers")}</SectionTitle>
          <Skeleton variant="rounded" height={264} />
        </Paper>
      )}

      {libError === null && isPhone && !libLoading && (
        <Paper component="section" aria-label={t("dashboard.numbers")} sx={{ p: 2, mb: 3 }}>
          <SectionTitle flush>{t("dashboard.numbers")}</SectionTitle>
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {tiles.map((tile) => (
              <Box component="li" key={tile.id} sx={{ borderTop: "1px solid", borderColor: "divider" }}>
                <Link
                  component={RouterLink}
                  to={listAddress(tile.view)}
                  underline="none"
                  sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 44, color: "text.primary" }}
                >
                  <Typography variant="body2">{tile.label}</Typography>
                  <Typography sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{tile.value}</Typography>
                </Link>
              </Box>
            ))}
          </Box>
        </Paper>
      )}

      {libError === null && (isPhone || !libLoading) && (
        <Paper component="section" sx={{ p: 2.5, mb: 3 }} aria-busy={libLoading ? true : undefined}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <SectionTitle flush>{t("dashboard.recentDocs.title")}</SectionTitle>
            <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => navigate("/document-control/library")} sx={PHONE_TARGET}>
              {t("dashboard.recentDocs.viewFullLibrary")}
            </Button>
          </Box>
          <RegisterTable
            columns={docColumns}
            rows={recentDocs}
            getRowId={(doc) => doc.id}
            label={t("dashboard.recentDocs.title")}
            loading={libLoading}
            empty={{ title: t("dashboard.recentDocs.empty") }}
          />
        </Paper>
      )}

      <Paper component="section" sx={{ p: 2.5 }} aria-busy={auditLoading ? true : undefined}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <SectionTitle flush>{t("dashboard.recentAudit.title")}</SectionTitle>
          {canViewAudit && (
            <Button size="small" endIcon={<ArrowForwardIcon />} onClick={() => navigate("/document-control/audit")} sx={PHONE_TARGET}>
              {t("dashboard.recentAudit.allEvents")}
            </Button>
          )}
        </Box>
        {!canViewAudit ? (
          <Typography variant="body2" sx={{ color: "text.secondary", py: 2 }}>{t("dashboard.recentAudit.restricted")}</Typography>
        ) : auditError !== null ? (
          <LoadErrorAlert
            message={getErrorMessage(auditError.err, t("dashboard.recentAudit.loadError"))}
            onRetry={() => setAuditReloadKey((k) => k + 1)}
          />
        ) : (
          <RegisterTable
            columns={auditColumns}
            rows={recentAudit}
            getRowId={(log) => log.id}
            label={t("dashboard.recentAudit.title")}
            loading={auditLoading}
            empty={{ title: t("dashboard.recentAudit.empty") }}
            renderPhoneCard={(log) => (
              <Stack spacing={0.25}>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  {formatUtcDateTime(log.timestamp)} · {log.userName || t("common.system")}
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: monospaceFontFamily }}>{recordText(log) || recordTypeText(log.entityName || log.recordType, t)}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{actionText(log, t)}</Typography>
              </Stack>
            )}
          />
        )}
      </Paper>

      <RegisterDocumentDialog
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        onSuccess={(created) => navigate(`/document-control/documents/${created.id}`)}
      />
    </LabPage>
  );
}
