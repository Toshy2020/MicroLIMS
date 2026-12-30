import { useState } from "react";
import { Box, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { RegisterTable, type RegisterColumn } from "../../../components/lab";
import { StatusBadge } from "../../../components/StatusBadge";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { FactList } from "../components/FactList";
import type { DocumentRevisionDto } from "../types/documentControlTypes";
import { RevisionFiles, type FileActions } from "./RevisionFiles";

const date = (value: string | null | undefined) => (value ? formatLabCalendarDate(value) : "—");

export function RevisionsTab({ revisions, fileActions }: { revisions: DocumentRevisionDto[]; fileActions: FileActions }) {
  const { t } = useTranslation("documentControl");
  const [open, setOpen] = useState<ReadonlySet<string | number>>(new Set());

  // A restricted revision shows its number, status and date only.
  const shown = (revision: DocumentRevisionDto, value: React.ReactNode) => (revision.restricted ? "—" : value);

  const columns: RegisterColumn<DocumentRevisionDto>[] = [
    { key: "revisionNumber", label: t("detail.revisions.columns.revision"), render: (r) => t("common.rev", { number: r.revisionNumber }) },
    { key: "revisionType", label: t("detail.revisions.columns.type"), render: (r) => shown(r, r.revisionType ? t(`revisionType.${r.revisionType}`, { defaultValue: r.revisionType }) : "—") },
    { key: "revisionStatus", label: t("detail.revisions.columns.status"), render: (r) => <StatusBadge status={r.revisionStatus} /> },
    { key: "effectiveDate", label: t("detail.revisions.columns.effectiveDate"), // A restricted revision shows one date: when it takes effect, else when it was started.
      render: (r) => (r.restricted && !r.effectiveDate ? t("detail.revisions.startedOn", { date: date(r.createdAt) }) : date(r.effectiveDate)) },
    { key: "nextReviewDate", label: t("detail.revisions.columns.nextReview"), render: (r) => shown(r, date(r.nextReviewDate)) },
    {
      key: "reasonForRevision",
      label: t("detail.revisions.columns.reasonForRevision"),
      render: (r) => (r.restricted ? t("detail.restricted") : r.reasonForRevision || "—")
    },
    { key: "files", label: t("detail.revisions.columns.files"), render: (r) => shown(r, t("detail.revisions.attached", { count: r.files.length })) },
    { key: "createdByName", label: t("detail.revisions.columns.createdBy"), render: (r) => shown(r, r.createdByName) }
  ];

  return (
    <Box>
      <RegisterTable
        columns={columns}
        rows={revisions}
        getRowId={(r) => r.id}
        label={t("detail.revisions.title")}
        empty={{ title: t("detail.revisions.empty") }}
        expandedIds={open}
        onToggleExpand={(id) =>
          setOpen((previous) => {
            const next = new Set(previous);
            if (!next.delete(id)) next.add(id);
            return next;
          })
        }
        isExpandable={(r) => !r.restricted}
        expandLabel={(r) => ({
          expand: t("detail.revisions.expand", { number: r.revisionNumber }),
          collapse: t("detail.revisions.collapse", { number: r.revisionNumber })
        })}
        renderExpanded={(r) => (
          <Box sx={{ p: 2 }}>
            <Typography component="h2" variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              {t("detail.revisions.factsTitle", { number: r.revisionNumber })}
            </Typography>
            <FactList
              columns={2}
              facts={[
                { label: t("detail.revisions.columns.seq"), value: r.revisionSequence },
                { label: t("detail.revisions.changeReference"), value: r.changeReference || "—" },
                { label: t("detail.details.origin"), value: t(`recordOrigin.${r.recordOrigin}`, { defaultValue: r.recordOrigin }) },
                { label: t("detail.details.createdBy"), value: `${r.createdByName} · ${formatUtcDateTime(r.createdAt)}` },
                { label: t("detail.overview.reviewCycle"), value: r.reviewCycleMonths ? t("common.months", { count: r.reviewCycleMonths }) : "—" },
                ...(r.cancelReason ? [{ label: t("detail.revisions.cancelReason"), value: r.cancelReason }] : [])
              ]}
            />
            <Box sx={{ mt: 1.5 }}>
              <RevisionFiles revision={r} actions={fileActions} />
            </Box>
          </Box>
        )}
      />
    </Box>
  );
}
