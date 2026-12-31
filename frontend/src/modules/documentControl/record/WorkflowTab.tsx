import { Box, Button, Typography } from "@mui/material";
import CompareArrowsIcon from "@mui/icons-material/CompareArrows";
import { useTranslation } from "../../../i18n";
import { RegisterTable, type RegisterColumn } from "../../../components/lab";
import { SectionTitle } from "../../../components/SectionTitle";
import { StatusBadge } from "../../../components/StatusBadge";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import type {
  DocumentMasterAssignmentDto,
  DocumentMasterDto,
  DocumentReviewTaskDto,
  PeriodicReviewTaskDto
} from "../types/documentControlTypes";

const TARGET = { minHeight: { xs: 44, sm: 30 } } as const;

interface Props {
  document: DocumentMasterDto;
  canManage: boolean;
  onAddAssignment: () => void;
  onRemoveAssignment: (id: number) => void;
  // null: could not be loaded - never shown as "none".
  reviews: DocumentReviewTaskDto[] | null;
  periodic: PeriodicReviewTaskDto[] | null;
  onRetry: () => void;
  onOpenReview: (task: DocumentReviewTaskDto) => void;
  onCompare?: () => void;
  onOpenPeriodic: (taskId: number) => void;
}

type AssignmentRow = Pick<DocumentMasterAssignmentDto, "id" | "assignmentRole" | "userFullName" | "userName" | "assignedByName"> & {
  assignedAt: string;
  primary: boolean;
};

export function WorkflowTab({
  document, canManage, onAddAssignment, onRemoveAssignment, reviews, periodic, onRetry, onOpenReview, onCompare, onOpenPeriodic
}: Props) {
  const { t } = useTranslation("documentControl");

  const assignments: AssignmentRow[] = [
    {
      id: 0, assignmentRole: "Owner", userFullName: document.documentOwnerName, userName: "", assignedByName: document.createdByName,
      assignedAt: document.createdAt, primary: true
    },
    ...document.assignments.filter((a) => a.isActive).map((a) => ({ ...a, primary: false }))
  ];

  const assignmentColumns: RegisterColumn<AssignmentRow>[] = [
    { key: "assignmentRole", label: t("detail.assignments.columns.role"), render: (a) => a.primary ? t("detail.assignments.documentOwner") : t(`detail.assignments.roles.${a.assignmentRole}`) },
    { key: "userFullName", label: t("detail.assignments.columns.assignedPerson") },
    { key: "userName", label: t("detail.assignments.columns.username"), render: (a) => a.userName || "—" },
    { key: "assignedAt", label: t("detail.assignments.columns.assignedAt"), render: (a) => formatUtcDateTime(a.assignedAt) },
    { key: "assignedByName", label: t("detail.assignments.columns.assignedBy") },
    {
      key: "actions",
      label: t("common.actions"),
      render: (a) =>
        a.primary ? t("detail.assignments.primaryOwner") : canManage ? (
          <Button type="button" size="small" color="error" sx={TARGET} onClick={() => onRemoveAssignment(a.id)} aria-label={t("detail.assignments.removeAria", { name: a.userFullName })}>
            {t("detail.assignments.remove")}
          </Button>
        ) : "—"
    }
  ];

  const reviewColumns: RegisterColumn<DocumentReviewTaskDto>[] = [
    { key: "id", label: t("detail.technicalReview.columns.taskId"), render: (r) => `#${r.id}` },
    { key: "revisionNumber", label: t("detail.technicalReview.columns.revision"), render: (r) => t("common.rev", { number: r.revisionNumber }) },
    { key: "assignedReviewerFullName", label: t("detail.technicalReview.columns.assignedReviewer"), render: (r) => `${r.assignedReviewerFullName} (${r.assignedReviewerUsername})` },
    { key: "status", label: t("detail.technicalReview.columns.status"), render: (r) => <StatusBadge status={r.status} /> },
    { key: "assignedAt", label: t("detail.technicalReview.columns.assignedDate"), render: (r) => formatLabCalendarDate(r.assignedAt) },
    { key: "dueDate", label: t("detail.technicalReview.columns.dueDate"), render: (r) => (r.dueDate ? formatLabCalendarDate(r.dueDate) : "—") },
    {
      key: "findings",
      label: t("detail.technicalReview.columns.findings"),
      render: (r) =>
        [
          t("detail.technicalReview.totalFindings", { count: r.totalFindingsCount }),
          r.openMandatoryFindingsCount > 0 ? t("detail.technicalReview.openMandatoryFindings", { count: r.openMandatoryFindingsCount }) : null
        ].filter(Boolean).join(" / ")
    },
    {
      key: "actions",
      label: t("detail.technicalReview.columns.actions"),
      render: (r) => (
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {onCompare && (
            <Button type="button" size="small" variant="outlined" startIcon={<CompareArrowsIcon />} onClick={onCompare} sx={TARGET}>
              {t("detail.technicalReview.dualPdf")}
            </Button>
          )}
          <Button type="button" size="small" variant="outlined" onClick={() => onOpenReview(r)} sx={TARGET}>
            {t("detail.technicalReview.openReview")}
          </Button>
        </Box>
      )
    }
  ];

  const periodicColumns: RegisterColumn<PeriodicReviewTaskDto>[] = [
    { key: "id", label: t("detail.periodicReview.columns.taskId"), render: (p) => `#${p.id}` },
    { key: "revisionNumber", label: t("detail.periodicReview.columns.revision"), render: (p) => t("common.rev", { number: p.revisionNumber }) },
    {
      key: "scheduledDueDate",
      label: t("detail.periodicReview.columns.dueDate"),
      render: (p) => (
        <Box sx={{ display: "flex", gap: 0.5, alignItems: "center", flexWrap: "wrap" }}>
          {formatLabCalendarDate(p.scheduledDueDate)}
          {p.isOverdue && <StatusBadge status="Overdue" label={t("detail.periodicReview.overdue")} />}
        </Box>
      )
    },
    { key: "status", label: t("detail.periodicReview.columns.status"), render: (p) => <StatusBadge status={p.status} /> },
    { key: "outcome", label: t("detail.periodicReview.columns.outcome"), render: (p) => (p.outcome ? t(`detail.periodicReview.outcomes.${p.outcome}`) : "—") },
    { key: "completedBy", label: t("detail.periodicReview.columns.assignedCompletedBy"), render: (p) => p.completedByFullName || p.assignedReviewerFullName || "—" },
    { key: "findings", label: t("detail.periodicReview.columns.findings"), render: (p) => t("detail.periodicReview.notesCount", { count: p.totalFindingsCount }) },
    {
      key: "actions",
      label: t("detail.periodicReview.columns.actions"),
      render: (p) => (
        <Button type="button" size="small" variant="outlined" onClick={() => onOpenPeriodic(p.id)} sx={TARGET}
          aria-label={t("detail.periodicReview.openNamed", { date: formatLabCalendarDate(p.scheduledDueDate) })}>
          {t("detail.periodicReview.openWorkspace")}
        </Button>
      )
    }
  ];

  const section = (title: string) => <SectionTitle>{title}</SectionTitle>;

  return (
    <Box>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        <SectionTitle flush>{t("detail.assignments.title")}</SectionTitle>
        {canManage && (
          <Button type="button" variant="outlined" onClick={onAddAssignment} sx={TARGET}>{t("detail.assignments.addButton")}</Button>
        )}
      </Box>
      <RegisterTable columns={assignmentColumns} rows={assignments} getRowId={(a) => a.id} label={t("detail.assignments.title")} empty={{ title: t("detail.assignments.empty") }} />

      {section(t("detail.technicalReview.title"))}
      {reviews === null ? (
        <LoadErrorAlert message={t("detail.parts.reviews")} onRetry={onRetry} />
      ) : (
        <RegisterTable columns={reviewColumns} rows={reviews} getRowId={(r) => r.id} label={t("detail.technicalReview.title")} empty={{ title: t("detail.technicalReview.empty") }} />
      )}

      {section(t("detail.periodicReview.title"))}
      <Typography variant="caption" sx={{ display: "block", color: "text.secondary", mb: 1 }}>{t("detail.periodicReview.subtitle")}</Typography>
      {periodic === null ? (
        <LoadErrorAlert message={t("detail.parts.periodic")} onRetry={onRetry} />
      ) : (
        <RegisterTable columns={periodicColumns} rows={periodic} getRowId={(p) => p.id} label={t("detail.periodicReview.title")} empty={{ title: t("detail.periodicReview.empty") }} />
      )}
    </Box>
  );
}
