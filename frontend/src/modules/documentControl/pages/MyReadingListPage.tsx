import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, Link, Paper, Stack, TextField, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { LabPage, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { ToneBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import type { StatusTone } from "../../../theme/statusTokens";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { formatLabCalendarDate, formatLabDate, formatUtcDateTime } from "../../../utils/formatDate";
import { MediaStatusTabs } from "../../laboratoryConfiguration/media/components/MediaStatusTabs";
import { ControlledPdfViewer } from "../components/ControlledPdfViewer";
import { DocumentAcknowledgementDialog } from "../components/DocumentAcknowledgementDialog";
import { phoneTarget } from "../documentControlStyles";
import { documentAcknowledgementService } from "../services/documentAcknowledgementService";
import { documentRevisionService } from "../services/documentRevisionService";
import { trainingAssignmentService } from "../services/trainingAssignmentService";
import type { AcknowledgementPresentationDto } from "../types/acknowledgementTypes";
import type { DocumentTrainingAssignmentDto } from "../types/trainingAssignmentTypes";

type Category = "toRead" | "overdue" | "done" | "replaced" | "other";
type View = Exclude<Category, "other"> | "all";
const VIEWS: View[] = ["toRead", "overdue", "done", "replaced", "all"];

// ML-DC-FRS-1C-001: pending, overdue, completed and superseded. Overdue work is not counted as pending too.
function categoryOf(a: DocumentTrainingAssignmentDto): Category {
  if (a.status === "Acknowledged" || a.status === "CompletedPassed") return "done";
  if (a.status === "SupersededIncomplete" || a.status === "TrainedOnSupersededOnly") return "replaced";
  if (a.isOverdue || a.status === "Overdue") return "overdue";
  if (a.status === "Assigned" || a.status === "Reading") return "toRead";
  return "other";
}

const isOpenWork = (a: DocumentTrainingAssignmentDto) => categoryOf(a) === "toRead" || categoryOf(a) === "overdue";

interface Viewing {
  assignment: DocumentTrainingAssignmentDto;
  fileId: number | null;
  fileName: string;
  revisionStatus: string;
}

export function MyReadingListPage() {
  const { t } = useTranslation("documentControl");
  const { fullName, username } = useAuth();
  // null until loaded: no count and no "nothing to read" is shown for a list that never arrived.
  const [assignments, setAssignments] = useState<DocumentTrainingAssignmentDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [view, setView] = useState<View>("toRead");
  const [search, setSearch] = useState("");
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [ack, setAck] = useState<{ assignment: DocumentTrainingAssignmentDto; context: AcknowledgementPresentationDto } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setAssignments(await trainingAssignmentService.getMyAssignments());
    } catch (err: unknown) {
      setLoadError(serverMessage(err) ?? getErrorMessage(err, t("readingList.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const read = async (assignment: DocumentTrainingAssignmentDto) => {
    setActionError(null);
    try {
      const revision = await documentRevisionService.getRevisionDetails(assignment.documentRevisionId);
      const pdf = revision.files.find((f) => f.fileRole === "ControlledPdf" && f.isActive);
      setViewing({ assignment, fileId: pdf?.id ?? null, fileName: pdf?.fileName ?? "", revisionStatus: revision.revisionStatus });
    } catch (err: unknown) {
      setActionError(serverMessage(err) ?? getErrorMessage(err, t("readingList.locateFileError")));
    }
  };

  const openAcknowledgement = async (assignment: DocumentTrainingAssignmentDto) => {
    setActionError(null);
    try {
      setAck({ assignment, context: await documentAcknowledgementService.getAcknowledgementContext(assignment.id) });
    } catch (err: unknown) {
      setActionError(serverMessage(err) ?? getErrorMessage(err, t("readingList.ackContextError")));
    }
  };

  const confirm = async (confirmed: boolean, comments?: string) => {
    if (!ack) return;
    await documentAcknowledgementService.submitAcknowledgement(ack.assignment.id, {
      assignmentId: ack.assignment.id,
      documentRevisionId: ack.assignment.documentRevisionId,
      confirmedLegalStatement: confirmed,
      comments: comments || null
    });
    await load();
  };

  const all = assignments ?? [];
  const inView = (a: DocumentTrainingAssignmentDto, v: View) => v === "all" || categoryOf(a) === v;
  const q = search.trim().toLowerCase();
  const rows = all.filter((a) => inView(a, view) &&
    (!q || [a.documentTitle, a.companyDocumentCode, a.microLimsDocumentId].some((text) => text.toLowerCase().includes(q))));

  const statusBadge = (a: DocumentTrainingAssignmentDto) => {
    const category = categoryOf(a);
    const tone: StatusTone = category === "done" ? "notDetected" : category === "overdue" ? "detected"
      : category === "replaced" ? "inconclusive" : category === "toRead" ? "info" : "pending";
    const key = category === "overdue" ? "Overdue" : a.status;
    return <ToneBadge tone={tone} label={t(`readingList.statuses.${key}`, { defaultValue: a.status })} />;
  };

  const code = (a: DocumentTrainingAssignmentDto) => (
    <Link component={RouterLink} to={`/document-control/documents/${a.documentMasterId}`}
      sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 } }}>
      {a.companyDocumentCode}
    </Link>
  );

  const titleBlock = (a: DocumentTrainingAssignmentDto) => (
    <>
      <Typography variant="body2" sx={{ fontWeight: 700 }}>{a.documentTitle}</Typography>
      <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("readingList.microLimsId", { id: a.microLimsDocumentId })}</Typography>
    </>
  );

  const due = (a: DocumentTrainingAssignmentDto) => {
    const days = Math.ceil(Math.abs(a.daysRemainingOrOverdue));
    return (
      <Box>
        <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatLabCalendarDate(a.dueDateUtc)}</Typography>
        {isOpenWork(a) && (
          <Typography variant="caption" sx={{ color: categoryOf(a) === "overdue" ? "error.main" : "text.secondary", fontWeight: categoryOf(a) === "overdue" ? 700 : 400 }}>
            {categoryOf(a) === "overdue" ? t("readingList.overdueBy", { count: days }) : t("readingList.daysRemaining", { count: days })}
          </Typography>
        )}
      </Box>
    );
  };

  // Only what the server recorded: an acknowledgement, or the first opening of the PDF.
  const reading = (a: DocumentTrainingAssignmentDto) =>
    a.acknowledgedAtUtc
      ? t("readingList.acknowledged", { date: formatUtcDateTime(a.acknowledgedAtUtc) })
      : a.openedAtUtc
        ? t("readingList.opened", { date: formatLabDate(a.openedAtUtc) })
        : t("readingList.notOpened");

  const actions = (a: DocumentTrainingAssignmentDto) => {
    const subject = `${a.companyDocumentCode} ${t("common.rev", { number: a.revisionNumber })}`;
    const readLabel = a.openedAtUtc ? t("readingList.readAgain") : t("readingList.read");
    return (
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
        <Button type="button" size="small" variant={isOpenWork(a) && !a.openedAtUtc ? "contained" : "outlined"} sx={phoneTarget}
          aria-label={t("common.namedControl", { action: readLabel, subject })} onClick={() => void read(a)}>
          {readLabel}
        </Button>
        {isOpenWork(a) && a.openedAtUtc && (
          <Button type="button" size="small" variant="contained" sx={phoneTarget}
            aria-label={t("common.namedControl", { action: t("readingList.acknowledge"), subject })} onClick={() => void openAcknowledgement(a)}>
            {t("readingList.acknowledge")}
          </Button>
        )}
      </Stack>
    );
  };

  const columns: RegisterColumn<DocumentTrainingAssignmentDto>[] = [
    { key: "code", label: t("readingList.columns.codeAndTitle"), render: (a) => <Box sx={{ minWidth: 200 }}>{code(a)}{titleBlock(a)}</Box> },
    { key: "rev", label: t("readingList.columns.rev"), render: (a) => a.revisionNumber },
    { key: "type", label: t("readingList.columns.assignment"), render: (a) => t(`readingList.types.${a.assignmentType}`) },
    { key: "status", label: t("readingList.columns.status"), render: statusBadge },
    { key: "due", label: t("readingList.columns.due"), render: due },
    { key: "reading", label: t("readingList.columns.reading"), render: reading },
    { key: "actions", label: t("readingList.columns.actions"), render: actions }
  ];

  return (
    <LabPage title={t("readingList.title")} subtitle={t("readingList.subtitle", { user: fullName || username || t("readingList.youFallback") })}>
      {loadError && <LoadErrorAlert message={loadError} onRetry={() => void load()} />}
      {actionError && <Alert severity="error" onClose={() => setActionError(null)}>{actionError}</Alert>}

      <MediaStatusTabs
        options={VIEWS.map((key) => ({ key, label: t(`readingList.tabs.${key}`), count: assignments ? all.filter((a) => inView(a, key)).length : null }))}
        value={view}
        onChange={setView}
        ariaLabel={t("readingList.tabsAria")}
        selectAriaLabel={t("readingList.tabsAria")}
      />

      <Paper variant="outlined" sx={{ p: 2, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1.5 }}>
        <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} label={t("readingList.search")}
          sx={{ minWidth: { xs: "100%", sm: 300 } }} />
        <Button type="button" variant="outlined" onClick={() => void load()} disabled={loading} sx={phoneTarget}>{t("readingList.refresh")}</Button>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("readingList.openFirst")}</Typography>
      </Paper>

      {(assignments || loading) && (
        <RegisterTable
          columns={columns}
          rows={rows}
          getRowId={(a) => a.id}
          loading={loading && !assignments}
          label={t("readingList.title")}
          empty={{ title: t(all.length === 0 ? "readingList.emptyAll" : "readingList.emptyFiltered") }}
          renderPhoneCard={(a) => (
            <Stack spacing={0.75}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 1 }}>
                {code(a)}
                {statusBadge(a)}
              </Box>
              <Box>{titleBlock(a)}</Box>
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {[t("common.rev", { number: a.revisionNumber }), t(`readingList.types.${a.assignmentType}`)].join(" · ")}
              </Typography>
              {due(a)}
              <Typography variant="body2">{reading(a)}</Typography>
              {actions(a)}
            </Stack>
          )}
        />
      )}

      {viewing && (
        <ControlledPdfViewer
          open
          // Reloaded on closing: the server has recorded the opening by then.
          onClose={() => { setViewing(null); void load(); }}
          fileId={viewing.fileId}
          fileName={viewing.fileName}
          companyDocumentCode={viewing.assignment.companyDocumentCode}
          microLimsDocumentId={viewing.assignment.microLimsDocumentId}
          revisionNumber={viewing.assignment.revisionNumber}
          title={viewing.assignment.documentTitle}
          revisionStatus={viewing.revisionStatus}
        />
      )}

      <DocumentAcknowledgementDialog open={ack !== null} context={ack?.context ?? null} onClose={() => setAck(null)} onConfirmAcknowledgement={confirm} />
    </LabPage>
  );
}
