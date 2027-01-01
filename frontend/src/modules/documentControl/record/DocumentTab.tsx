import { Box, Button, Chip, Paper, Typography, useTheme, type SxProps, type Theme } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { SectionTitle } from "../../../components/SectionTitle";
import { StatusBadge } from "../../../components/StatusBadge";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { formatRoleName } from "../../../utils/userDisplay";
import { FactList } from "../components/FactList";
import type { DocumentMasterDto, DocumentRevisionDto, PeriodicReviewTaskDto, ElectronicSignatureDto } from "../types/documentControlTypes";
import { RevisionFiles, type FileActions } from "./RevisionFiles";
import { activeFile, type RecordRevisions } from "./recordModel";

export interface ReadinessLine {
  key: string;
  label: string;
  state: string;
  action?: { label: string; onClick: () => void };
}

interface Props {
  document: DocumentMasterDto;
  revisions: RecordRevisions;
  fileActions: FileActions;
  // What a new draft still needs before it can be submitted; null when that is not the reader's concern.
  readiness: ReadinessLine[] | null;
  signature: ElectronicSignatureDto | null;
  // The completed periodic review that asked for the document to be made obsolete.
  recommendation: PeriodicReviewTaskDto | null;
}

const date = (value: string | null | undefined) => (value ? formatLabCalendarDate(value) : "—");

/** A revision card: title left and status right in its head; the edge says whether it may be used. */
function Card({ label, edge, title, note, status, children }: {
  label: string;
  edge: SxProps<Theme>;
  title: string;
  note?: string;
  status: string;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <Paper component="section" variant="outlined" aria-label={label} sx={[{ overflow: "hidden" }, ...(Array.isArray(edge) ? edge : [edge])]}>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1, px: 2, py: 1.25, bgcolor: "action.hover", borderBottom: "1px solid", borderColor: "divider" }}>
        <Box>
          <SectionTitle flush>{title}</SectionTitle>
          {note && <Typography variant="body2" sx={{ fontWeight: 700, color: theme.custom.status.pending.text }}>{note}</Typography>}
        </Box>
        <StatusBadge status={status} />
      </Box>
      <Box sx={{ p: 2 }}>{children}</Box>
    </Paper>
  );
}

export function DocumentTab({ document, revisions, fileActions, readiness, signature, recommendation }: Props) {
  const { t } = useTranslation("documentControl");
  const { effective, preparation, current } = revisions;
  const effectivePdf = activeFile(effective, "ControlledPdf");
  const scheduled = preparation?.revisionStatus === "FutureEffective";
  const months = current?.reviewCycleMonths;
  const theme = useTheme();
  const isVoid = document.recordStatus === "Void";
  const typeText = (type: string | null | undefined) => (type ? t(`revisionType.${type}`, { defaultValue: type }) : "—");

  const restrictedNote = <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("detail.restricted")}</Typography>;

  const preparationCard = (revision: DocumentRevisionDto) => (
    <Card
      label={t(scheduled ? "detail.cards.scheduled" : "detail.cards.preparation", { number: revision.revisionNumber })}
      edge={{ borderStyle: "dashed" }}
      title={t(scheduled ? "detail.cards.scheduled" : "detail.cards.preparation", { number: revision.revisionNumber })}
      note={t("detail.cards.notForUse")}
      status={revision.revisionStatus}
    >
      {revision.restricted ? (
        <>
          <FactList
            facts={[revision.effectiveDate
              ? { label: t("detail.facts.effectiveFrom"), value: date(revision.effectiveDate) }
              : { label: t("detail.facts.started"), value: date(revision.createdAt) }]}
          />
          {restrictedNote}
        </>
      ) : (
        <>
          <FactList
            facts={[
              ...(scheduled ? [{ label: t("detail.facts.effectiveFrom"), value: date(revision.effectiveDate) }] : [{ label: t("detail.facts.started"), value: date(revision.createdAt) }]),
              { label: t("detail.facts.reason"), value: revision.reasonForRevision || "—" },
              { label: t("detail.facts.type"), value: typeText(revision.revisionType) }
            ]}
          />
          {signature && (
            <Box sx={{ mt: 1.5, p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>
                {t("detail.signature.signedBy", { name: signature.userFullNameSnapshot, username: signature.usernameSnapshot, role: formatRoleName(signature.roleSnapshot, signature.roleNameSnapshot) })}
              </Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatUtcDateTime(signature.signedAt)}</Typography>
              <Typography variant="body2">{t("detail.signature.meaning", { meaning: signature.meaningText || signature.meaningOfSignature })}</Typography>
            </Box>
          )}
          <Box sx={{ mt: 1.5 }}>
            <RevisionFiles revision={revision} actions={fileActions} />
          </Box>
        </>
      )}
    </Card>
  );

  return (
    <Box>
      {readiness && (
        <Paper component="section" variant="outlined" aria-label={t("detail.readiness.title")} sx={{ p: 2, mb: 2 }}>
          <SectionTitle flush>{t("detail.readiness.title")}</SectionTitle>
          <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
            {readiness.map((line) => (
              <Box component="li" key={line.key} sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1, py: 0.75, borderTop: "1px solid", borderColor: "divider" }}>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 160 }}>{line.label}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{line.state}</Typography>
                {line.action && (
                  <Button type="button" size="small" onClick={line.action.onClick} sx={{ minHeight: { xs: 44, sm: 30 } }}>{line.action.label}</Button>
                )}
              </Box>
            ))}
          </Box>
        </Paper>
      )}

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: (effective && preparation && !isVoid) || recommendation ? "1fr 1fr" : "1fr" }, alignItems: "start", mb: 2 }}>
        {effective && (
          <Card
            label={t("detail.cards.inUse", { number: effective.revisionNumber })}
            edge={{ borderColor: theme.custom.status.notDetected.border, borderWidth: 2, borderTopWidth: 5 }}
            title={t("detail.cards.inUse", { number: effective.revisionNumber })}
            status={effective.revisionStatus}
          >
            {effectivePdf && (
              <Button type="button" variant="contained" onClick={() => fileActions.view(effective, effectivePdf)} sx={{ minHeight: { xs: 44, sm: 36 }, mb: 1 }}>
                {t("detail.cards.viewEffective")}
              </Button>
            )}
            <Typography variant="body2" sx={{ mb: 1 }}>
              {[
                t("detail.facts.effectiveOn", { date: date(effective.effectiveDate) }),
                t("detail.facts.nextReviewOn", { date: date(effective.nextReviewDate) }),
                effective.revisionType && typeText(effective.revisionType)
              ].filter(Boolean).join(" · ")}
            </Typography>
            <RevisionFiles revision={effective} actions={fileActions} />
          </Card>
        )}
        {!isVoid && preparation && (effective || scheduled) && preparationCard(preparation)}
        {!effective && current && (!scheduled || isVoid) && (
          <Paper component="section" variant="outlined" aria-label={t("detail.cards.files", { number: current.revisionNumber })} sx={{ p: 2 }}>
            <SectionTitle flush>{t("detail.cards.files", { number: current.revisionNumber })}</SectionTitle>
            {current.restricted ? restrictedNote : <RevisionFiles revision={current} actions={fileActions} />}
          </Paper>
        )}
        {recommendation && (
          <Paper component="section" variant="outlined" aria-label={t("detail.recommendation.title")} sx={{ p: 2 }}>
            <SectionTitle flush>{t("detail.recommendation.title")}</SectionTitle>
            <FactList
              facts={[
                { label: t("detail.recommendation.outcome"), value: t("detail.recommendation.obsolescence") },
                { label: t("detail.recommendation.by"), value: recommendation.completedByFullName || recommendation.completedByUsername || "—" },
                { label: t("detail.recommendation.completed"), value: recommendation.completedAt ? formatUtcDateTime(recommendation.completedAt) : "—" },
                { label: t("detail.recommendation.summary"), value: recommendation.reviewSummary || "—" }
              ]}
            />
          </Paper>
        )}
      </Box>

      <Paper component="section" variant="outlined" aria-label={t("detail.details.title")} sx={{ p: 2 }}>
        <SectionTitle flush>{t("detail.details.title")}</SectionTitle>
        <Box sx={{ display: "grid", gap: { xs: 1, md: 3 }, gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" } }}>
          <FactList
            facts={[
              { label: t("detail.overview.documentClassification"), value: `${document.documentTypeName} (${document.documentTypeCode})` },
              { label: t("detail.overview.confidentialityLevel"), value: t(`confidentiality.${document.confidentiality}`, { defaultValue: document.confidentiality }) },
              { label: t("detail.overview.departmentAndSection"), value: `${document.departmentName} / ${document.sectionNames?.length ? document.sectionNames.join(", ") : document.sectionName}` },
              { label: t("detail.overview.category"), value: document.category || "—" },
              { label: t("detail.overview.reviewCycle"), value: months ? t("common.months", { count: months }) : "—" },
              { label: t("detail.details.origin"), value: t(`recordOrigin.${document.recordOrigin}`, { defaultValue: document.recordOrigin }) }
            ]}
          />
          <Box>
            <FactList
              facts={[
                { label: t("detail.details.owner"), value: document.documentOwnerName },
                { label: t("detail.details.createdBy"), value: `${document.createdByName} · ${formatUtcDateTime(document.createdAt)}` },
                {
                  label: t("detail.details.modifiedBy"),
                  value: document.modifiedByName && document.modifiedAt ? `${document.modifiedByName} · ${formatUtcDateTime(document.modifiedAt)}` : "—"
                }
              ]}
            />
            <Typography variant="body2" sx={{ color: "text.secondary", mt: 1.5, mb: 0.5 }}>{t("detail.details.keywords")}</Typography>
            {document.keywords.length === 0 ? (
              <Typography variant="body2">{t("detail.details.noKeywords")}</Typography>
            ) : (
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                {document.keywords.map((keyword) => <Chip key={keyword} label={keyword} size="small" />)}
              </Box>
            )}
          </Box>
        </Box>
      </Paper>
    </Box>
  );
}
