import {
  Button, Box, Typography,
  Grid, Paper, useTheme
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import ScienceIcon from "@mui/icons-material/Science";
import { MediaGptDetail } from "../types/mediaGptTypes";
import { brandColors } from "../../../theme";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { DetailTable } from "../../../components/lab/DetailTable";
import { OutcomeBadge } from "./OutcomeBadge";
import { formatDateTimeWithTimeZone, formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { useTranslation } from "../../../i18n";

interface MediaGptDetailDialogProps {
  open: boolean;
  onClose: () => void;
  detail: MediaGptDetail | null;
}

function formatDateTime(iso?: string | null): string {
  if (!iso || iso.startsWith("0001")) return "—";
  return formatDateTimeWithTimeZone(iso);
}

export function MediaGptDetailDialog({ open, onClose, detail }: MediaGptDetailDialogProps) {
  const { t } = useTranslation("reports");
  const theme = useTheme();

  if (!detail) return null;

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      titleSx={{ pb: 1 }}
      title={
        <Box component="span" sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flex: 1, minWidth: 0 }}>
          <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <ScienceIcon sx={{ color: theme.palette.primary.main }} />
            <Box component="span" sx={{ display: "block" }}>
              <Typography component="span" sx={{ display: "block", fontSize: 17, fontWeight: 800, color: theme.palette.primary.main }}>
                {t("mediaGpt.detail.title")}
              </Typography>
              <Typography variant="caption" sx={{ color: "text.secondary", fontSize: 12 }}>
                {t("mediaGpt.detail.lotNumber")} <strong>{detail.lotNumber}</strong> • {detail.mediaType}
              </Typography>
            </Box>
          </Box>
          <Box component="span" sx={{ mr: 1 }}>
            <OutcomeBadge status={detail.evaluationOutcome || detail.evaluationStatus} />
          </Box>
        </Box>
      }
      actions={
        <Button onClick={onClose} variant="outlined" startIcon={<CloseIcon />}>
          {t("mediaGpt.detail.close")}
        </Button>
      }
    >
      {/* Lot Identity & Preparation Metadata */}
      <Paper sx={{ p: 2, mb: 2.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5 }}>
          {t("mediaGpt.detail.section1")}
        </Typography>
        <Grid container spacing={2}>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.mediaTypeName")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{detail.mediaType}</Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.sourceMaterial")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {detail.manufacturerName} {t("mediaGpt.detail.lotLabel", { lot: detail.manufacturerLot || "—" })}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.prepExpiryDate")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {formatDateTime(detail.preparedAt)} • {t("mediaGpt.detail.expPrefix", { date: detail.expiryDate && !detail.expiryDate.startsWith("0001") ? formatLabCalendarDate(detail.expiryDate) : "—" })}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.totalWeightVolume")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {detail.totalWeight} g / {detail.totalVolume}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.autoclaveProgramLoad")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {detail.autoclaveName || "—"} ({detail.autoclaveProgram}) • {detail.loadType || "—"}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.tempCyclePh")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {detail.temperature}°C ({detail.cycleTime} {t("mediaGpt.detail.cycleUnit")}, #{detail.cycleNumber}) • pH {detail.ph}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.preparedBy")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {detail.preparedByName}, {formatDateTime(detail.preparedAt)}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 6
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("mediaGpt.detail.releaseStatusDecidedBy")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              <span style={{ color: detail.isReleasedForUse ? brandColors.ok : "inherit" }}>
                {detail.approvalStatus} {detail.isReleasedForUse && t("mediaGpt.detail.releasedForRoutine")}
              </span>
              {detail.approvedByName && ` ${t("mediaGpt.detail.decidedByOn", { name: detail.approvedByName, date: formatUtcDateTime(detail.approvedAt) })}`}
            </Typography>
          </Grid>
        </Grid>
      </Paper>

      {/* Evaluation Summary */}
      <Box sx={{ mb: 2 }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1 }}>
          <Typography sx={{ fontSize: 14, fontWeight: 700, color: theme.palette.primary.main }}>
            {t("mediaGpt.detail.section2", { count: detail.challenges.length })}
          </Typography>
          <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
            {t("mediaGpt.detail.evaluationTypeLabel")} <strong>{detail.evaluationType}</strong>
            {detail.evaluationCompletedByName && ` ${t("mediaGpt.detail.completedByOn", { name: detail.evaluationCompletedByName, date: formatUtcDateTime(detail.evaluationCompletedAt) })}`}
          </Typography>
        </Box>

        <DetailTable
          label={t("mediaGpt.detail.section2", { count: detail.challenges.length })}
          rows={detail.challenges}
          getRowId={(c) => c.id}
          emptyTitle={t("mediaGpt.detail.noChallenges")}
          columns={[
            {
              key: "organism",
              label: t("mediaGpt.detail.columns.organismAtcc"),
              rowHeader: true,
              render: (c) => (
                <>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 700 }}>{c.organismName}</Typography>
                  {c.atccNumber && (
                    <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                      ATCC {c.atccNumber} {c.challengeRole ? `(${c.challengeRole})` : ""}
                    </Typography>
                  )}
                </>
              )
            },
            { key: "source", label: t("mediaGpt.detail.columns.strainSource"), render: (c) => c.strainSource || "—" },
            { key: "inoculum", label: t("mediaGpt.detail.columns.inoculum"), render: (c) => c.initialInoculum },
            {
              key: "actual",
              label: t("mediaGpt.detail.columns.actualResults"),
              render: (c) => (
                <>
                  {c.recoveryPercent !== null && (
                    <Box>
                      <strong>{c.recoveryPercent}%</strong> {t("mediaGpt.detail.recovery")}
                      <Typography variant="caption" sx={{ display: "block", color: "text.secondary", fontSize: 12 }}>
                        {t("mediaGpt.detail.newOldRef", { newCount: c.newMediaCount, oldCount: c.oldMediaCount, refLot: c.referenceMediaLot || "—" })}
                      </Typography>
                    </Box>
                  )}
                  {c.growthObserved !== null && (
                    <Box>
                      {t("mediaGpt.detail.growthLabel")} <strong>{c.growthObserved ? t("mediaGpt.detail.observed") : t("mediaGpt.detail.noGrowth")}</strong>
                    </Box>
                  )}
                  {c.observedDescription && (
                    <Box>
                      {t("mediaGpt.detail.observedLabel")} <em>{c.observedDescription}</em>
                    </Box>
                  )}
                  {c.isTurbid !== null && (
                    <Box>
                      {t("mediaGpt.detail.appearanceLabel")} <strong>{c.isTurbid ? t("mediaGpt.detail.turbid") : t("mediaGpt.detail.clear")}</strong>
                    </Box>
                  )}
                </>
              )
            },
            {
              key: "criteria",
              label: t("mediaGpt.detail.columns.acceptanceCriteria"),
              render: (c) => (
                <Box component="span" sx={{ color: "text.secondary" }}>
                  {c.expectedMinRecoveryPercent !== null && c.expectedMaxRecoveryPercent !== null && (
                    <span>{c.expectedMinRecoveryPercent}% – {c.expectedMaxRecoveryPercent}%</span>
                  )}
                  {c.growthObserved !== null && <span>{t("mediaGpt.detail.noGrowthExpected")}</span>}
                  {c.expectedDescription && <span>{t("mediaGpt.detail.expectedLabel", { expected: c.expectedDescription })}</span>}
                  {c.isTurbid !== null && <span>{t("mediaGpt.detail.turbidGrowthExpected")}</span>}
                </Box>
              )
            },
            {
              key: "outcome",
              label: t("mediaGpt.detail.columns.outcome"),
              render: (c) => <OutcomeBadge status={c.outcome || "Pending"} label={c.outcome || t("mediaGpt.detail.pending")} />
            },
            {
              key: "analyst",
              label: t("mediaGpt.detail.columns.analystReadDate"),
              render: (c) => (c.readByName ? (
                <>
                  <div>{c.readByName}</div>
                  <Typography variant="caption" sx={{ color: "text.secondary", fontSize: 12 }}>
                    {formatUtcDateTime(c.readAt)}
                  </Typography>
                </>
              ) : (
                <Typography component="span" sx={{ color: "text.secondary" }}>{t("mediaGpt.detail.pending")}</Typography>
              ))
            }
          ]}
        />
      </Box>
    </FloatingDialog>
  );
}
