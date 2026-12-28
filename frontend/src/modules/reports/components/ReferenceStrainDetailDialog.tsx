import {
  Button, Box, Typography,
  Grid, Paper,
  Stack, useTheme
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import BiocontrolIcon from "@mui/icons-material/Coronavirus";
import AcUnitIcon from "@mui/icons-material/AcUnit";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import HistoryToggleOffIcon from "@mui/icons-material/HistoryToggleOff";
import HubIcon from "@mui/icons-material/Hub";
import { ReferenceStrainDetail } from "../types/referenceStrainTypes";
import { brandColors } from "../../../theme";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { DetailTable } from "../../../components/lab/DetailTable";
import { StatusBadge } from "../../../components/StatusBadge";
import { OutcomeBadge } from "./OutcomeBadge";
import { formatDateTimeWithTimeZone, formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";

interface ReferenceStrainDetailDialogProps {
  open: boolean;
  onClose: () => void;
  detail: ReferenceStrainDetail | null;
}

function formatCalendarDate(iso?: string | null): string {
  if (!iso || iso.startsWith("0001")) return "—";
  return formatLabCalendarDate(iso);
}

function formatDateTime(iso?: string | null): string {
  if (!iso || iso.startsWith("0001")) return "—";
  return formatDateTimeWithTimeZone(iso);
}

export function ReferenceStrainDetailDialog({ open, onClose, detail }: ReferenceStrainDetailDialogProps) {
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
            <BiocontrolIcon sx={{ color: theme.palette.primary.main }} />
            <Box component="span" sx={{ display: "block" }}>
              <Typography component="span" sx={{ display: "block", fontSize: 17, fontWeight: 800, color: theme.palette.primary.main }}>
                {t("referenceStrain.detail.title")}
              </Typography>
              <Typography variant="caption" sx={{ color: "text.secondary", fontSize: 12 }}>
                {t("referenceStrain.detail.subtitle")}<strong>{detail.cryovialCode}</strong> • {detail.strainName} {detail.atccNumber ? `(ATCC ${detail.atccNumber})` : ""}
              </Typography>
            </Box>
          </Box>
          <Stack component="span" direction="row" spacing={1} sx={{ mr: 1 }}>
            <StatusBadge status={detail.approvalStatus} />
            {detail.isDestroyed && (
              <OutcomeBadge status="Destroyed" label={t("referenceStrain.detail.destroyed")} />
            )}
          </Stack>
        </Box>
      }
      actions={
        <Button onClick={onClose} variant="outlined" startIcon={<CloseIcon />}>
          {t("referenceStrain.detail.close")}
        </Button>
      }
    >
      {/* Batch Identity & Source Provenance */}
      <Paper sx={{ p: 2, mb: 2.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
        <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.palette.primary.main, mb: 1.5 }}>
          {t("referenceStrain.detail.section1")}
        </Typography>
        <Grid container spacing={2}>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.strainOrganism")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 700 }}>
              {detail.strainName} {detail.atccNumber ? `(ATCC ${detail.atccNumber})` : ""}
            </Typography>
            {detail.strainCode && (
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                {t("referenceStrain.detail.strainCodeLine", {
                  code: detail.strainCode,
                  collection: detail.cultureCollection,
                  number: detail.strainNumber ? ` ${detail.strainNumber}` : ""
                })}
              </Typography>
            )}
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.sourceDisc")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {detail.sourceMaterialName} {t("referenceStrain.detail.batchLabel", { batch: detail.sourceMaterialBatchNumber || "—" })}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.discReceipt")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {formatCalendarDate(detail.sourceMaterialReceivingDate)} {t("referenceStrain.detail.receivedCount", { count: detail.sourceMaterialQuantityReceived })}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.manufacturerName")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {detail.manufacturerName || "—"}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.prepExpiryDate")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
              {formatDateTime(detail.preparedAt)} • {t("referenceStrain.detail.expPrefix", { date: formatCalendarDate(detail.expiryDate) })}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.vialsPreparedRemaining")}</Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: detail.vialsRemaining > 0 ? brandColors.ok : brandColors.err }}>
              {t("referenceStrain.detail.vialsSummary", { remaining: detail.vialsRemaining, prepared: detail.numberOfVialsPrepared })}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.storagePhysicalCheck")}</Typography>
            <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>
              {detail.storageCondition || "—"} {detail.physicalCheckConfirmed ? t("referenceStrain.detail.physicalCheckConfirmed") : (detail.physicalCheckText ? `(${detail.physicalCheckText})` : "")} {detail.physicalCheckConfirmed && detail.physicalCheckText ? t("referenceStrain.detail.notesPrefix", { notes: detail.physicalCheckText }) : ""}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.preparedBy")}</Typography>
            <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>
              {detail.preparedByName}, {formatDateTime(detail.preparedAt)}
            </Typography>
          </Grid>
          <Grid
            size={{
              xs: 12,
              sm: 4
            }}>
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("referenceStrain.detail.approvedBy")}</Typography>
            <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>
              {detail.approvedByName ? t("referenceStrain.detail.approvedByOn", { name: detail.approvedByName, date: formatUtcDateTime(detail.approvedAt) }) : t("referenceStrain.detail.pendingApproval")}
            </Typography>
          </Grid>
        </Grid>
      </Paper>

      {/* Identity Confirmation Panel */}
      <Box sx={{ mb: 2.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <FactCheckIcon sx={{ color: theme.palette.primary.main, fontSize: 20 }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: theme.palette.primary.main }}>
            {t("referenceStrain.detail.section2", { count: detail.identityConfirmations.length })}
          </Typography>
        </Box>

        <DetailTable
          label={t("referenceStrain.detail.section2", { count: detail.identityConfirmations.length })}
          rows={detail.identityConfirmations}
          getRowId={(i) => i.id}
          emptyTitle={t("referenceStrain.detail.noIdentityConfirmations")}
          columns={[
            { key: "media", label: t("referenceStrain.detail.mediaLotVerified"), rowHeader: true, render: (i) => `${i.mediaLotNumber || "—"} ${i.mediaName ? `(${i.mediaName})` : ""}`.trim() },
            { key: "incubator", label: t("referenceStrain.detail.incubator"), render: (i) => i.incubatorName || "—" },
            { key: "window", label: t("referenceStrain.detail.incubationWindow"), render: (i) => `${formatDateTime(i.incubationStart)} – ${formatDateTime(i.incubationEnd)}` },
            { key: "obs", label: t("referenceStrain.detail.purityMorphology"), render: (i) => <strong>{i.observationText}</strong> }
          ]}
        />
      </Box>

      {/* Thaw History */}
      <Box sx={{ mb: 2.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <HistoryToggleOffIcon sx={{ color: theme.palette.primary.main, fontSize: 20 }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: theme.palette.primary.main }}>
            {t("referenceStrain.detail.section3", { count: detail.thawHistory.length })}
          </Typography>
        </Box>

        <DetailTable
          label={t("referenceStrain.detail.section3", { count: detail.thawHistory.length })}
          rows={detail.thawHistory}
          getRowId={(thaw) => thaw.id}
          emptyTitle={t("referenceStrain.detail.noThawEvents")}
          columns={[
            { key: "thawedAt", label: t("referenceStrain.detail.thawedDateTime"), rowHeader: true, render: (thaw) => formatDateTime(thaw.thawedAt) },
            { key: "thawedBy", label: t("referenceStrain.detail.thawedByAnalyst"), render: (thaw) => thaw.thawedByName },
            { key: "notes", label: t("referenceStrain.detail.notesPurpose"), render: (thaw) => thaw.notes || "—" }
          ]}
        />
      </Box>

      {/* Usage Log: Primary (Direct GPT Challenges) */}
      <Box sx={{ mb: 2.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <AcUnitIcon sx={{ color: theme.palette.primary.main, fontSize: 20 }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: theme.palette.primary.main }}>
            {t("referenceStrain.detail.section4", { count: detail.directUsageLog.length })}
          </Typography>
        </Box>

        <DetailTable
          label={t("referenceStrain.detail.section4", { count: detail.directUsageLog.length })}
          rows={detail.directUsageLog}
          getRowId={(u) => u.challengeId}
          emptyTitle={t("referenceStrain.detail.noUsageLog")}
          columns={[
            { key: "mediaLot", label: t("referenceStrain.detail.mediaLotQualified"), rowHeader: true, render: (u) => <Box component="span" sx={{ color: theme.palette.primary.main }}>{u.mediaLotNumber}</Box> },
            { key: "mediaType", label: t("referenceStrain.detail.mediaType"), render: (u) => u.mediaType },
            { key: "evalType", label: t("referenceStrain.detail.evaluationType"), render: (u) => u.evaluationType },
            { key: "role", label: t("referenceStrain.detail.challengeRole"), render: (u) => u.challengeRole || t("referenceStrain.detail.standardChallenge") },
            { key: "outcome", label: t("referenceStrain.detail.outcome"), render: (u) => <OutcomeBadge status={u.outcome || "Pending"} label={u.outcome || t("referenceStrain.detail.pending")} /> },
            { key: "readBy", label: t("referenceStrain.detail.readByDate"), render: (u) => (u.readByName ? `${u.readByName} (${formatUtcDateTime(u.readAt)})` : t("referenceStrain.detail.pending")) }
          ]}
        />
      </Box>

      {/* Secondary Indirect Rollup */}
      <Paper sx={{ p: 2, bgcolor: theme.custom.status.purple.bg, border: "1px solid", borderColor: theme.custom.status.purple.text, borderRadius: 1.5 }}>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.5 }}>
          <HubIcon sx={{ color: theme.palette.primary.main, fontSize: 24, mt: 0.25 }} />
          <Box>
            <Typography sx={{ fontSize: 13, fontWeight: 800, color: theme.palette.primary.main, mb: 0.5 }}>
              {t("referenceStrain.detail.downstreamTitle")}
            </Typography>
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.primary" }}>
              {detail.indirectUsageSummary}
            </Typography>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.5 }}>
              <Trans
                i18nKey="referenceStrain.detail.downstreamStats"
                ns="reports"
                values={{ lots: detail.distinctQualifiedMediaLotsCount, orders: detail.indirectTestOrdersCount }}
                components={{ strong: <strong /> }}
              />
            </Typography>
          </Box>
        </Box>
      </Paper>
    </FloatingDialog>
  );
}
