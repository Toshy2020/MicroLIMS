import { Alert, Box, Button, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography, useMediaQuery, useTheme } from "@mui/material";
import { tableHeadSx } from "../../../../theme";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import { Link as RouterLink } from "react-router-dom";
import { useTranslation } from "../../../../i18n";
import { SourceBadge } from "../../../../components/instruments";
import { StatusBadge } from "../../../../components/StatusBadge";
import { evaluationTypeLabel } from "../../../../services/masterDataOptions";
import { monospaceFontFamily } from "../../../../theme/palette";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../../utils/formatDate";
import { workflowEventLabel } from "../../../../utils/workflowEventLabel";
import { atccDigits, formatTemperatureRange } from "../../mediaEvaluation/evaluationDisplay";
import { PreparationWhereUsedPanel } from "../../../testPreparation/components/PreparationWhereUsedPanel";
import type { MediaEvaluationDetail, MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";
import type { MediaSummary } from "../types/mediaSummaryTypes";

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "130px 1fr", sm: "155px 1fr" },
        gap: 1.5,
        alignItems: "start",
        py: 0.45
      }}
    >
      <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{label}</Typography>
      <Box sx={{ fontSize: 13, fontWeight: 500, color: "text.primary", minWidth: 0 }}>{children}</Box>
    </Box>
  );
}

interface MediaLotOverviewProps {
  lot: MediaLot;
  summary: MediaSummary | null;
  evaluation: MediaEvaluationDetail | null;
  // The summary could not be read: what lives only on it is unknown, not "none".
  summaryFailed?: boolean;
  evaluationFailed?: boolean;
  onOpenEvaluation?: () => void;
}

export function MediaLotOverview({ lot, summary, evaluation, summaryFailed = false, evaluationFailed = false }: MediaLotOverviewProps) {
  const { t } = useTranslation("labConfig");
  const summaryMissing = summaryFailed && !summary;
  const notLoaded = t("media.lotRecord.notLoaded");

  const additives = summary?.additives ?? lot.additives ?? [];
  const manufacturer = lot.material?.manufacturerName || summary?.manufacturerName || lot.manufacturerName || "";
  const batch = lot.material?.batchNumber || summary?.manufacturerLot || lot.manufacturerLot || "";
  const evalType = evaluation?.evaluationType ?? summary?.evaluation?.evaluationType ?? null;
  const evalStatus = evaluation?.status ?? summary?.evaluation?.status ?? null;
  const evalOutcome = evaluation?.outcome ?? summary?.evaluation?.outcome ?? null;

  return (
    <Stack spacing={2}>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
          gap: 2
        }}
      >
        {/* Preparation card */}
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
          <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1.5 }}>
            {t("media.lotRecord.sections.preparation")}
          </Typography>
          <FieldRow label={t("media.lotRecord.fields.preparedOn")}>
            <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {lot.preparedAt ? formatDateTimeWithTimeZone(lot.preparedAt) : "—"}
            </Box>
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.preparedBy")}>
            {summaryMissing ? notLoaded : summary?.preparedByName || "—"}
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.dehydratedStock")}>
            {lot.material?.materialName || summary?.materialName || "—"}
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.manufacturerBatch")}>
            {manufacturer || batch ? (
              <>
                {manufacturer ? `${manufacturer}` : "—"}
                {batch ? (
                  <>
                    {" · "}
                    <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>
                      {batch}
                    </Box>
                  </>
                ) : null}
              </>
            ) : (
              "—"
            )}
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.totalWeight")}>
            <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
                {lot.totalWeight != null ? t("media.lotRecord.weightUnit", { weight: lot.totalWeight }) : "—"}
              </Box>
              <SourceBadge provenance={lot.totalWeightProvenance ?? summary?.totalWeightProvenance} />
            </Stack>
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.totalVolume")}>
            <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {lot.totalVolume || "—"}
            </Box>
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.phAt25")}>
            <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
                {lot.ph != null ? String(lot.ph) : "—"}
              </Box>
              <SourceBadge provenance={lot.phProvenance ?? summary?.phProvenance} />
            </Stack>
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.expiryDate")}>
            <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {lot.expiryDate ? formatLabCalendarDate(lot.expiryDate) : "—"}
            </Box>
          </FieldRow>
        </Paper>

        {/* Sterilisation card */}
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
          <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1.5 }}>
            {t("media.lotRecord.sections.sterilisation")}
          </Typography>
          <FieldRow label={t("media.lotRecord.fields.autoclave")}>
            {summary?.autoclaveName ? (
              <Box component="span" sx={{ fontWeight: 600 }}>{summary.autoclaveName}</Box>
            ) : summaryMissing ? (
              notLoaded
            ) : lot.autoclaveEquipmentId != null ? (
              `#${lot.autoclaveEquipmentId}`
            ) : (
              "—"
            )}
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.programLoad")}>
            {lot.autoclaveProgram || "—"}
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.loadType")}>
            {lot.loadType || "—"}
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.temperature")}>
            <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {lot.temperature != null ? t("media.lotRecord.tempUnit", { temp: lot.temperature }) : "—"}
            </Box>
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.cycleTime")}>
            <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {lot.cycleTime != null ? t("media.lotRecord.minutesUnit", { minutes: lot.cycleTime }) : "—"}
            </Box>
          </FieldRow>
          <FieldRow label={t("media.lotRecord.fields.cycleNumber")}>
            <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>
              {lot.cycleNumber != null ? t("media.lotRecord.cycleHash", { number: lot.cycleNumber }) : "—"}
            </Box>
          </FieldRow>
        </Paper>

        {/* Additives card */}
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }} data-testid="media-lot-additives">
          <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1.5 }}>
            {t("media.lotRecord.sections.additives")}
          </Typography>
          {additives.length === 0 ? (
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              {summaryMissing ? notLoaded : t("media.lotRecord.noAdditives")}
            </Typography>
          ) : (
            <Stack spacing={1}>
              {additives.map((a, idx) => (
                <Typography key={`${a.code}-${idx}`} sx={{ fontSize: 13 }}>
                  <Box component="span" sx={{ fontWeight: 700 }}>{a.name}</Box>{" "}
                  <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontSize: 12.5 }}>
                    ({a.code})
                  </Box>
                  : {a.quantity} {a.unit}
                  <Box component="span" sx={{ color: "text.secondary" }}>
                    {" · "}
                    {a.kind === "StockLot"
                      ? t("media.lotRecord.additiveStockLot")
                      : t("media.lotRecord.additivePreparedSolution")}
                  </Box>
                </Typography>
              ))}
            </Stack>
          )}
        </Paper>

        {/* Evaluation card */}
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
          <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1.5 }}>
            {evalType
              ? t("media.lotRecord.sections.evaluationWithType", { type: evaluationTypeLabel(evalType) })
              : t("media.lotRecord.sections.evaluation")}
          </Typography>
          {!evalType && !evaluation && !summary?.evaluation ? (
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
              {summaryMissing || evaluationFailed ? notLoaded : t("media.lotRecord.noEvaluation")}
            </Typography>
          ) : (
            <Stack spacing={0.5}>
              <FieldRow label={t("media.lotRecord.fields.evaluation")}>
                {evaluation ? (
                  <Link
                    component={RouterLink}
                    to={`/laboratory-configuration/media-evaluation/${evaluation.id}`}
                    sx={{ fontWeight: 600 }}
                  >
                    {evalType ? evaluationTypeLabel(evalType) : `#${evaluation.id}`}
                  </Link>
                ) : evalType ? (
                  evaluationTypeLabel(evalType)
                ) : (
                  "—"
                )}
              </FieldRow>
              <FieldRow label={t("media.lotRecord.fields.status")}>
                {evalStatus ? <StatusBadge status={evalStatus} /> : "—"}
              </FieldRow>
              <FieldRow label={t("media.lotRecord.fields.outcome")}>
                {evalOutcome ? <StatusBadge status={evalOutcome} /> : "—"}
              </FieldRow>
              <FieldRow label={t("media.lotRecord.fields.challenges")}>
                {evaluation && evaluation.challenges.length > 0 ? (
                  <Stack spacing={0.5}>
                    {evaluation.challenges.map((c) => (
                      <Typography key={c.id} sx={{ fontSize: 13 }}>
                        <Box component="span" sx={{ fontStyle: "italic" }}>
                          {c.organism?.scientificName || "—"}
                        </Box>
                        {c.organism?.atccNumber
                          ? ` ${t("media.lotRecord.atccSuffix", { atcc: atccDigits(c.organism.atccNumber) })}`
                          : ""}
                        {" · "}
                        {c.outcome ? statusText(c.outcome) : t("media.lotRecord.challengePending")}
                      </Typography>
                    ))}
                  </Stack>
                ) : summary?.evaluation?.challenges && summary.evaluation.challenges.length > 0 ? (
                  <Stack spacing={0.5}>
                    {summary.evaluation.challenges.map((c, idx) => (
                      <Typography key={`${c.organismName}-${idx}`} sx={{ fontSize: 13 }}>
                        <Box component="span" sx={{ fontStyle: "italic" }}>{c.organismName}</Box>
                        {" · "}
                        {c.outcome ? statusText(c.outcome) : t("media.lotRecord.challengePending")}
                      </Typography>
                    ))}
                  </Stack>
                ) : (
                  "—"
                )}
              </FieldRow>
              {evaluation && (
                <Box sx={{ pt: 1 }}>
                  <Link
                    component={RouterLink}
                    to={`/laboratory-configuration/media-evaluation/${evaluation.id}`}
                    sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, fontSize: 13, fontWeight: 600 }}
                  >
                    {t("media.lotRecord.openEvaluationLink")}
                    <ArrowForwardIcon sx={{ fontSize: 15 }} aria-hidden="true" />
                  </Link>
                </Box>
              )}
            </Stack>
          )}
        </Paper>
      </Box>

      {/* Where used card */}
      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
        <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1 }}>
          {t("media.lotRecord.sections.whereUsed")}
        </Typography>
        <PreparationWhereUsedPanel lot={{ mediaId: lot.id }} />
      </Paper>

      {/* Release signatures & lifecycle timeline */}
      {summaryMissing && (
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
          <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1.5 }}>
            {t("media.lotRecord.sections.signaturesAndTimeline")}
          </Typography>
          <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{notLoaded}</Typography>
        </Paper>
      )}
      {summary && (summary.signatures.length > 0 || summary.timeline.length > 0) && (
        <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
          <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1.5 }}>
            {t("media.lotRecord.sections.signaturesAndTimeline")}
          </Typography>
          <Stack spacing={1.5}>
            {summary.signatures.map((sig, idx) => (
              <Box
                key={`${sig.username}-${sig.signedAt}-${idx}`}
                sx={{ p: 1.5, borderRadius: 1.5, border: "1px solid", borderColor: "divider", bgcolor: "background.default" }}
              >
                <Typography sx={{ fontSize: 13, fontWeight: 700 }}>
                  {sig.printedName} ({sig.role})
                </Typography>
                <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
                  {sig.meaningText} · {sig.username} · {formatDateTimeWithTimeZone(sig.signedAt)}
                </Typography>
                {sig.comment && (
                  <Typography sx={{ fontSize: 12.5, mt: 0.5 }}>{sig.comment}</Typography>
                )}
              </Box>
            ))}
            {summary.timeline.map((ev, idx) => (
              <Box key={`${ev.eventType}-${ev.timestamp}-${idx}`} sx={{ display: "flex", gap: 1.5, flexWrap: "wrap" }}>
                <Typography sx={{ fontSize: 12.5, color: "text.secondary", fontVariantNumeric: "tabular-nums", minWidth: 170 }}>
                  {formatDateTimeWithTimeZone(ev.timestamp)}
                </Typography>
                <Box>
                  <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
                    {workflowEventLabel(ev.eventType, ev.decision, t)} · {ev.performedByName}
                  </Typography>
                  {ev.comment && (
                    <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>{ev.comment}</Typography>
                  )}
                </Box>
              </Box>
            ))}
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}

function statusText(outcome: string): string {
  return outcome;
}

export function MediaLotEvaluationTab({
  evaluation,
  summary,
  unknown = false
}: {
  evaluation: MediaEvaluationDetail | null;
  summary: MediaSummary | null;
  // A part that could hold the evaluation failed to load: "no evaluation" cannot be said.
  unknown?: boolean;
}) {
  const { t } = useTranslation("labConfig");

  if (!evaluation && !summary?.evaluation) {
    return (
      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
        <Alert severity={unknown ? "warning" : "info"}>
          {t(unknown ? "media.lotRecord.evaluationUnknown" : "media.lotRecord.noEvaluation")}
        </Alert>
      </Paper>
    );
  }

  const evalType = evaluation?.evaluationType ?? summary?.evaluation?.evaluationType ?? "";
  const assignedAt = evaluation?.assignedAt ?? summary?.evaluation?.assignedAt ?? null;
  const evalStatus = evaluation?.status ?? summary?.evaluation?.status ?? null;
  const evalOutcome = evaluation?.outcome ?? summary?.evaluation?.outcome ?? null;

  const pending = t("media.lotRecord.challengePending");
  const incubationText = (temperature: string | null | undefined, duration: string | null | undefined) =>
    t("media.lotRecord.incubationValue", {
      temp: temperature ? formatTemperatureRange(temperature) : "—",
      duration: duration ?? "—"
    });
  const rows: ChallengeRow[] = evaluation
    ? evaluation.challenges.map((c) => ({
        key: String(c.id),
        organism: c.organism?.scientificName || "—",
        role: c.challengeRole ?? null,
        source: c.cryovial?.code ?? c.lyophilizedDisk?.materialName ?? pending,
        incubation: c.incubation ? incubationText(c.incubation.temperature, c.incubation.duration) : pending,
        outcome: c.outcome ?? null
      }))
    : (summary?.evaluation?.challenges ?? []).map((c, idx) => ({
        key: `${c.organismName}-${idx}`,
        organism: c.organismName,
        role: c.challengeRole ?? null,
        source: c.cryovialCode || pending,
        incubation: c.temperature ? incubationText(c.temperature, c.duration) : pending,
        outcome: c.outcome ?? null
      }));

  return (
    <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2.5 }}>
      <Stack spacing={2}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <Box>
            <Typography sx={{ fontSize: 16, fontWeight: 700 }}>{evaluationTypeLabel(evalType)}</Typography>
            <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
              {assignedAt ? formatDateTimeWithTimeZone(assignedAt) : "—"}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1}>
            {evalStatus && <StatusBadge status={evalStatus} />}
            {evalOutcome && <StatusBadge status={evalOutcome} />}
          </Stack>
        </Box>

        {rows.length > 0 && <ChallengeResults rows={rows} />}

        {evaluation && (
          <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
            <Button
              component={RouterLink}
              to={`/laboratory-configuration/media-evaluation/${evaluation.id}`}
              variant="contained"
              endIcon={<ArrowForwardIcon />}
            >
              {t("media.lotRecord.openEvaluationLink")}
            </Button>
          </Box>
        )}
      </Stack>
    </Paper>
  );
}

interface ChallengeRow {
  key: string;
  organism: string;
  role: string | null;
  source: string;
  incubation: string;
  outcome: string | null;
}

function ChallengeResults({ rows }: { rows: ChallengeRow[] }) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));

  const columns = {
    organism: t("media.selectedLotWorkspace.columns.organism"),
    source: t("media.lotRecord.organismSource"),
    incubation: t("media.selectedLotWorkspace.columns.incubation"),
    outcome: t("media.selectedLotWorkspace.columns.outcome")
  };
  const organism = (row: ChallengeRow) => (
    <>
      <Box component="span" sx={{ fontStyle: "italic", fontWeight: 600 }}>{row.organism}</Box>
      {row.role ? ` (${row.role})` : ""}
    </>
  );
  const outcome = (row: ChallengeRow) =>
    row.outcome ? <StatusBadge status={row.outcome} /> : t("media.lotRecord.challengePending");

  if (isPhone) {
    return (
      <Stack component="ul" spacing={1.5} sx={{ listStyle: "none", m: 0, p: 0 }}>
        {rows.map((row) => (
          <Box component="li" key={row.key} sx={{ p: 1.5, borderRadius: 1.5, border: "1px solid", borderColor: "divider" }}>
            <Typography sx={{ fontSize: 14, mb: 0.75 }}>{organism(row)}</Typography>
            <FieldRow label={columns.source}>{row.source}</FieldRow>
            <FieldRow label={columns.incubation}>{row.incubation}</FieldRow>
            <FieldRow label={columns.outcome}>{outcome(row)}</FieldRow>
          </Box>
        ))}
      </Stack>
    );
  }

  return (
    <TableContainer>
      <Table size="small" sx={{ border: "1px solid", borderColor: "divider" }}>
        <TableHead>
          <TableRow sx={tableHeadSx}>
            <TableCell>{columns.organism}</TableCell>
            <TableCell>{columns.source}</TableCell>
            <TableCell>{columns.incubation}</TableCell>
            <TableCell>{columns.outcome}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>{organism(row)}</TableCell>
              <TableCell>{row.source}</TableCell>
              <TableCell>{row.incubation}</TableCell>
              <TableCell>{outcome(row)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
