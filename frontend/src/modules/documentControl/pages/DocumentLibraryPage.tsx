import { useState, useEffect, useCallback, useMemo } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import { Alert, Box, Button, Chip, Link, Stack, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import { toast } from "sonner";

import { useTranslation } from "../../../i18n";
import { LabPage, RegisterTable, type RegisterColumn, type RegisterRowAction } from "../../../components/lab";
import { useTableState } from "../../../components/lab/table/useTableState";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { StatusBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { monospaceFontFamily } from "../../../theme/palette";
import { serverMessage, getErrorMessage } from "../../../utils/errorMessage";
import { formatLabCalendarDate } from "../../../utils/formatDate";
import { RegisterFilterBar } from "../../laboratoryConfiguration/shared/RegisterFilterBar";
import { MediaStatusTabs } from "../../laboratoryConfiguration/media/components/MediaStatusTabs";
import { documentControlService } from "../services/documentControlService";
import { RegisterDocumentDialog } from "../components/RegisterDocumentDialog";
import { ControlledPdfViewer } from "../components/ControlledPdfViewer";
import { VoidDocumentDialog } from "../components/VoidDocumentDialog";
import { libraryStatus } from "../documentDisplay";
import type {
  DocumentDepartmentDto,
  DocumentLibraryCounts,
  DocumentLibraryView,
  DocumentMasterDto,
  DocumentMasterSummaryDto,
  DocumentRevisionStatus,
  DocumentTypeDto
} from "../types/documentControlTypes";

const TABLE_KEY = "documentControl.library";

const REVISION_STATUSES: readonly DocumentRevisionStatus[] = [
  "Draft", "InReview", "AwaitingApproval", "FutureEffective", "Effective", "Superseded", "Obsolete", "Cancelled"
];
// The statuses no tab covers.
const RARE_STATUSES: readonly DocumentRevisionStatus[] = ["AwaitingApproval", "Superseded", "Cancelled"];

const VIEWS: readonly DocumentLibraryView[] = [
  "InWork", "Draft", "Scheduled", "Effective", "ReviewOverdue", "Void", "Obsolete", "NoPdf"
];
// Reached from the dashboard's lists; a tab only while chosen.
const HIDDEN_TABS: readonly DocumentLibraryView[] = ["Draft", "NoPdf"];

const COUNT_OF: Record<DocumentLibraryView, keyof DocumentLibraryCounts> = {
  All: "all", InWork: "inWork", Draft: "draft", Scheduled: "scheduled", Effective: "effective",
  ReviewOverdue: "reviewOverdue", Void: "void", NoPdf: "noPdf", Obsolete: "obsolete"
};

const SORTABLE: ReadonlySet<string> = new Set(["companyDocumentCode", "microLimsDocumentId", "title", "effectiveDate"]);

const PHONE_TARGET = { minHeight: { xs: 44, sm: 30 } } as const;

function textFilter(filters: Record<string, string | string[]>, name: string): string {
  const value = filters[name];
  return typeof value === "string" ? value : "";
}

const revisionNumberOf = (doc: DocumentMasterSummaryDto) =>
  doc.inUse?.revisionNumber ?? doc.inPreparation?.revisionNumber ?? doc.currentEffectiveRevisionNumber ?? "";

interface ViewerState {
  fileId: number;
  fileName: string;
  companyCode: string;
  microLimsId: string;
  revision: string;
  title: string;
  status: string;
}

export function DocumentLibraryPage() {
  const { t } = useTranslation("documentControl");
  const navigate = useNavigate();
  const { role, permissions } = useAuth();
  // Voiding stays Controller-only (FRS-1A §4.1:86); registration follows Documents.Register.
  const isController = role === "SectionHead";
  const canRegister = permissions.includes(PERMISSIONS.DOCUMENTS_REGISTER);

  const [documents, setDocuments] = useState<DocumentMasterSummaryDto[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [counts, setCounts] = useState<DocumentLibraryCounts | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tableState = useTableState(TABLE_KEY);
  const { setFilter, setSearch, applyState } = tableState;
  const { filters } = tableState.state;
  const searchTerm = tableState.state.search;
  const selectedType = textFilter(filters, "documentTypeId");
  const selectedDept = textFilter(filters, "departmentId");
  const selectedStatus = textFilter(filters, "revisionStatus");
  const includeCancelledVoided = textFilter(filters, "showVoided") === "true";
  // "reviewOverdue=true" is the address saved views and old links use for the overdue tab.
  const view =
    VIEWS.find((v) => v === textFilter(filters, "view")) ??
    (textFilter(filters, "reviewOverdue") === "true" ? "ReviewOverdue" : undefined);
  const page = tableState.page;
  const pageSize = tableState.state.pageSize === "all" ? 100 : tableState.state.pageSize;
  const activeSort = tableState.state.sort && SORTABLE.has(tableState.state.sort.key) ? tableState.state.sort : null;
  const sortBy = activeSort?.key;
  const sortDir = activeSort?.direction;

  const parsedTypeId = selectedType !== "" && Number.isFinite(Number(selectedType)) ? Number(selectedType) : undefined;
  const parsedDeptId = selectedDept !== "" && Number.isFinite(Number(selectedDept)) ? Number(selectedDept) : undefined;
  const parsedStatus = REVISION_STATUSES.find((s) => s === selectedStatus);

  const [types, setTypes] = useState<DocumentTypeDto[]>([]);
  const [departments, setDepartments] = useState<DocumentDepartmentDto[]>([]);
  // Kept apart from `error`, which every library fetch clears.
  const [filtersFailed, setFiltersFailed] = useState(false);

  const [registerOpen, setRegisterOpen] = useState(false);
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const [voidTarget, setVoidTarget] = useState<DocumentMasterDto | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);

  useEffect(() => {
    Promise.all([documentControlService.getTypes(), documentControlService.getDepartments()])
      .then(([typeList, departmentList]) => {
        setTypes(typeList);
        setDepartments(departmentList);
      })
      .catch(() => setFiltersFailed(true));
  }, []);

  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    // An answer to an earlier filter must not overwrite the list of a later one.
    let stale = false;
    setLoading(true);
    setError(null);
    documentControlService
      .getLibrary({
        searchTerm: searchTerm.trim() || undefined,
        documentTypeId: parsedTypeId,
        departmentId: parsedDeptId,
        revisionStatus: parsedStatus,
        includeCancelledAndVoided: includeCancelledVoided,
        ...(view ? { view } : {}),
        sortBy,
        sortDir,
        page,
        pageSize
      })
      .then((res) => {
        if (stale) return;
        setDocuments(res.items);
        setTotalCount(res.totalCount);
        setCounts(res.counts ?? null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(getErrorMessage(err, t("library.loadError")));
        setDocuments([]);
        setTotalCount(null);
        setCounts(null);
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [searchTerm, parsedTypeId, parsedDeptId, parsedStatus, includeCancelledVoided, view, sortBy, sortDir, page, pageSize, reloadKey, t]);

  const hasFilters = Boolean(searchTerm || selectedType || selectedDept || selectedStatus || view || includeCancelledVoided);

  const resetFilters = () =>
    applyState({ filters: {}, search: "", sort: tableState.state.sort, pageSize: tableState.state.pageSize }, tableState.viewId);

  const chooseView = (next: DocumentLibraryView | "All") => {
    const kept = Object.fromEntries(
      Object.entries(filters).filter(([name]) => !["view", "reviewOverdue", "showVoided"].includes(name))
    );
    applyState(
      { filters: next === "All" ? kept : { ...kept, view: next }, search: searchTerm, sort: tableState.state.sort, pageSize: tableState.state.pageSize },
      tableState.viewId
    );
  };

  const tabs = (["All", "InWork", "Draft", "Scheduled", "Effective", "ReviewOverdue", "Void", "Obsolete", "NoPdf"] as const)
    .filter((key) => key === view || !HIDDEN_TABS.includes(key as DocumentLibraryView))
    .map((key) => ({ key, label: t(`library.views.${key}`), count: counts ? counts[COUNT_OF[key]] : null }));

  const openPdf = useCallback(async (doc: DocumentMasterSummaryDto) => {
    try {
      const full = await documentControlService.getById(doc.id);
      const current =
        full.revisions.find((r) => r.id === full.currentEffectiveRevisionId) ??
        [...full.revisions].sort((a, b) => b.revisionSequence - a.revisionSequence)[0];
      const pdf = current?.files?.find((f) => f.fileRole === "ControlledPdf" && f.isActive);
      if (!pdf) {
        toast.warning(t("library.noPdfWarning"));
        return;
      }
      setViewer({
        fileId: pdf.id,
        fileName: pdf.fileName,
        companyCode: doc.companyDocumentCode,
        microLimsId: doc.microLimsDocumentId,
        revision: current.revisionNumber,
        title: doc.title,
        status: current.revisionStatus
      });
    } catch (err: unknown) {
      toast.error(t("library.loadFileError", { error: serverMessage(err) ?? getErrorMessage(err, t("common.unknownError")) }), { duration: Infinity });
    }
  }, [t]);

  // The window shows the record's facts and sends the version they were read with.
  const startVoid = useCallback(async (doc: DocumentMasterSummaryDto) => {
    try {
      setVoidTarget(await documentControlService.getById(doc.id));
      setVoidOpen(true);
    } catch (err: unknown) {
      toast.error(serverMessage(err) ?? getErrorMessage(err, t("library.loadError")), { duration: Infinity });
    }
  }, [t]);

  const rowActions = (doc: DocumentMasterSummaryDto): RegisterRowAction[] => {
    const actions: RegisterRowAction[] = [
      { label: t("library.actions.open"), onClick: () => navigate(`/document-control/documents/${doc.id}`) },
      {
        label: t("library.actions.openPdf"),
        onClick: () => void openPdf(doc),
        reason: doc.hasControlledPdf ? undefined : t("library.noPdfWarning")
      }
    ];
    // Never effective and not void; the server refuses anything else.
    if (isController && doc.recordStatus === "Active" && !doc.currentEffectiveRevisionId && !doc.derivedStatus) {
      actions.push({ label: t("library.actions.void"), danger: true, onClick: () => void startVoid(doc) });
    }
    return actions;
  };

  const codeLink = (doc: DocumentMasterSummaryDto) => (
    <Link
      component={RouterLink}
      to={`/document-control/documents/${doc.id}`}
      sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 } }}
    >
      {doc.companyDocumentCode}
    </Link>
  );

  const statusCell = (doc: DocumentMasterSummaryDto) => {
    const { status, tag } = libraryStatus(doc, t);
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 0.5 }}>
        <StatusBadge status={status} />
        {tag && <Chip label={tag} size="small" variant="outlined" />}
        {doc.reviewOverdue && <StatusBadge status="Overdue" label={t("library.reviewOverdueChip")} />}
      </Box>
    );
  };

  const filesCell = (doc: DocumentMasterSummaryDto) => (
    <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
      {doc.hasControlledPdf && (
        <Button
          type="button"
          size="small"
          variant="outlined"
          startIcon={<PictureAsPdfOutlinedIcon fontSize="small" />}
          aria-label={t("library.viewPdfAria", { code: doc.companyDocumentCode })}
          onClick={() => void openPdf(doc)}
          sx={PHONE_TARGET}
        >
          {t("library.files.pdf")}
        </Button>
      )}
      {doc.hasSourceFile && <Chip label={t("library.files.source")} size="small" variant="outlined" />}
      {!doc.hasControlledPdf && (
        <Typography variant="caption" sx={{ color: "text.secondary" }}>
          {doc.hasSourceFile ? t("library.files.noPdf") : t("library.files.none")}
        </Typography>
      )}
    </Stack>
  );

  const effectiveText = (doc: DocumentMasterSummaryDto) =>
    doc.effectiveDate ? formatLabCalendarDate(doc.effectiveDate) : t("library.pending");

  const columns = useMemo<RegisterColumn<DocumentMasterSummaryDto>[]>(
    () => [
      { key: "companyDocumentCode", label: t("library.columns.companyCode"), nowrap: true, sortable: true, render: codeLink },
      {
        key: "title",
        label: t("library.columns.title"),
        sortable: true,
        render: (doc) => (
          <Box sx={{ minWidth: 200 }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{doc.title}</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {[doc.microLimsDocumentId, doc.documentTypeCode, doc.departmentName].join(" · ")}
            </Typography>
          </Box>
        )
      },
      {
        key: "currentRevisionNumber",
        label: t("library.columns.rev"),
        align: "center",
        render: (doc) => (
          <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{revisionNumberOf(doc)}</Typography>
        )
      },
      { key: "status", label: t("library.columns.status"), render: statusCell },
      {
        key: "documentOwnerUserName",
        label: t("library.columns.owner"),
        render: (doc) => <Typography variant="body2" sx={{ minWidth: 140 }}>{doc.documentOwnerName}</Typography>
      },
      {
        key: "effectiveDate",
        label: t("library.columns.effectiveDate"),
        sortable: true,
        render: (doc) => (
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{effectiveText(doc)}</Typography>
        )
      },
      { key: "files", label: t("library.columns.files"), render: filesCell },
      {
        key: "microLimsDocumentId",
        label: t("library.columns.microLimsId"),
        nowrap: true,
        sortable: true,
        render: (doc) => (
          <Typography variant="caption" sx={{ fontFamily: monospaceFontFamily }}>{doc.microLimsDocumentId}</Typography>
        )
      },
      { key: "documentTypeCode", label: t("library.columns.type"), render: (doc) => doc.documentTypeCode },
      {
        key: "departmentName",
        label: t("library.columns.deptSection"),
        render: (doc) =>
          [doc.departmentName, doc.sectionNames?.length ? doc.sectionNames.join(", ") : doc.sectionName].join(" · ")
      }
    ],
    // The cell renderers close over `t` and `openPdf` only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, openPdf]
  );

  const statusOptions = [...RARE_STATUSES];
  if (parsedStatus && !statusOptions.includes(parsedStatus)) statusOptions.push(parsedStatus);

  return (
    <LabPage
      title={t("library.title")}
      subtitle={t("library.subtitle")}
      actions={canRegister ? (
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setRegisterOpen(true)} sx={{ minHeight: { xs: 44, sm: 36 } }}>
          {t("library.registerNew")}
        </Button>
      ) : undefined}
    >
      {filtersFailed && (
        <Alert severity="error" sx={{ mb: 2 }}>{t("library.filtersFailed")}</Alert>
      )}
      {error && <LoadErrorAlert message={error} onRetry={reload} sx={{ mb: 2 }} />}

      <Stack spacing={1.5} sx={{ mb: 2 }}>
        <MediaStatusTabs
          options={tabs}
          value={view ?? "All"}
          onChange={chooseView}
          ariaLabel={t("library.views.aria")}
          selectAriaLabel={t("library.views.aria")}
        />
        <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("library.withoutVoid")}</Typography>
        <RegisterFilterBar
          search={searchTerm}
          onSearch={setSearch}
          searchLabel={t("library.filters.searchPlaceholder")}
          selects={[
            {
              label: t("library.filters.documentType"),
              value: types.some((type) => String(type.id) === selectedType) ? selectedType : "",
              allLabel: t("library.filters.allTypes"),
              options: types.map((type) => ({ value: String(type.id), label: `${type.code}: ${type.name}` })),
              onChange: (value) => setFilter("documentTypeId", value || null)
            },
            {
              label: t("library.filters.department"),
              value: departments.some((d) => String(d.id) === selectedDept) ? selectedDept : "",
              allLabel: t("library.filters.allDepartments"),
              options: departments.map((d) => ({ value: String(d.id), label: `${d.code}: ${d.name}` })),
              onChange: (value) => setFilter("departmentId", value || null)
            },
            {
              label: t("library.filters.more"),
              emptyLabel: t("library.filters.more"),
              value: parsedStatus ?? "",
              allLabel: t("library.filters.allStatuses"),
              options: statusOptions.map((status) => ({ value: status, label: t(`library.statuses.${status}`) })),
              onChange: (value) => setFilter("revisionStatus", value || null)
            }
          ]}
          resultCount={totalCount}
          onRefresh={reload}
          refreshing={loading}
          onReset={hasFilters ? resetFilters : undefined}
          table={{ tableKey: TABLE_KEY, tableState }}
          countOnFilters
        />
      </Stack>

      {!error && (
        <RegisterTable
          columns={columns}
          rows={documents}
          getRowId={(doc) => doc.id}
          tableKey={TABLE_KEY}
          tableState={tableState}
          loading={loading}
          serverPaged={{
            totalCount: totalCount ?? 0,
            sortableColumns: SORTABLE,
            onSortChange: tableState.setSort,
            sort: activeSort
          }}
          rowActions={rowActions}
          rowActionsLabel={(doc) => doc.companyDocumentCode}
          renderPhoneCard={(doc, menuButton) => (
            <Stack spacing={0.75}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 1 }}>
                {codeLink(doc)}
                {statusCell(doc)}
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>{doc.title}</Typography>
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                {[t("common.rev", { number: revisionNumberOf(doc) }), doc.documentOwnerName, effectiveText(doc)].join(" · ")}
              </Typography>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
                {filesCell(doc)}
                {menuButton}
              </Box>
            </Stack>
          )}
          empty={{ title: t("library.emptyTitle"), description: t("library.emptyDescription") }}
        />
      )}

      <ControlledPdfViewer
        open={viewer !== null}
        onClose={() => setViewer(null)}
        fileId={viewer?.fileId ?? null}
        fileName={viewer?.fileName}
        companyDocumentCode={viewer?.companyCode ?? ""}
        microLimsDocumentId={viewer?.microLimsId ?? ""}
        revisionNumber={viewer?.revision ?? ""}
        title={viewer?.title ?? ""}
        revisionStatus={viewer?.status ?? ""}
      />

      <RegisterDocumentDialog
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        onSuccess={(created) => {
          reload();
          navigate(`/document-control/documents/${created.id}`);
        }}
      />

      <VoidDocumentDialog
        open={voidOpen}
        onClose={() => setVoidOpen(false)}
        onSuccess={reload}
        onReload={async () => {
          if (voidTarget) setVoidTarget(await documentControlService.getById(voidTarget.id));
        }}
        document={voidTarget}
      />
    </LabPage>
  );
}
