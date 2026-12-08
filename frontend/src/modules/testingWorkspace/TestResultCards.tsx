import { useEffect, useState } from "react";
import { SopMethodDetails } from "./components/SopMethodDetails";
import { useTranslation } from "../../i18n";
import { CollapsibleTestCard, SecondaryToggle } from "./CollapsibleTestCard";
import { CheckIcon, CrossIcon, DotIcon, dt, humanize, LOCATION_STATUS_COLOR } from "./SampleReportPage";
import { IncubationDetail, SampleLocationDetail, TestOrderSummaryDetail } from "./types/sampleSummaryTypes";
import { pathogenObservationLabel } from "./utils/pathogenObservationLabel";
import { parseTitrationSnapshot } from "./utils/titrationSnapshot";
import { formatAnalysisConditions } from "./utils/moistureRetentionHelpers";
import { HplcReviewPanel, hplcPanelResults } from "../hplcWorkspace/review/HplcReviewPanel";
import { IcpReviewPanel } from "./icp/IcpReviewPanel";
import { isIcpCalculation } from "./icp/icpReviewTypes";
import { UvReviewPanel, isUvCalculation } from "./uv/UvReviewPanel";
import { decimalsOf, withoutUnit } from "./utils/resultDisplay";
import { ReceiveService } from "../receiving/services/ReceiveService";
import { SourceBadge, findReadingProvenances } from "../../components/instruments";
import { PhotoViewer } from "../../components/photos/PhotoViewer";
import { evidencePhotoService, type EvidencePhotoItem } from "../../services/evidencePhotoService";
import {
  matchBiochemicalPhotos,
  matchCountReadingPhotos,
  matchLocationPhotos,
  matchPathogenObservationPhotos
} from "./utils/photoMatching";

function LocationIsolates({ locations }: { locations: SampleLocationDetail[] }) {
  const { t } = useTranslation("identification");
  return locations.flatMap((location) => (location.isolates ?? []).map((isolate) => (
    <div key={isolate.number}>
      {t("locationIsolate", {
        location: location.locationName,
        number: isolate.number,
        identity: isolate.finalIdentity ?? t("noFinalIdentity")
      })}
      {isolate.voidReason && <div>{t("voidedIsolate", { reason: isolate.voidReason })}</div>}
    </div>
  )));
}

function ReportOrganisms({ names }: { names: string[] }) {
  const { t } = useTranslation("identification");
  return <div>{t("identifiedOrganisms", { names: names.join(", ") })}</div>;
}

// An outsourced result cites its report in each parameter's calculation snapshot.
export function externalReportId(a: NonNullable<TestOrderSummaryDetail["analysis"]>): number | null {
  for (const p of a.parameterResults) {
    try {
      const id = p.calculationJson ? JSON.parse(p.calculationJson)?.reportDocumentId : null;
      if (typeof id === "number") return id;
    } catch { /* not JSON: no report to link */ }
  }
  return null;
}

export function ExternalLabSubtitle({ lab, reportId }: { lab: string; reportId: number | null }) {
  const { t } = useTranslation("testingWorkspace");
  const open = async (e: React.MouseEvent) => {
    e.stopPropagation(); // the card header toggles on click
    const url = URL.createObjectURL(await ReceiveService.getSampleDocumentContent(reportId!));
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <>
      <span className="location-status-chip" style={{ background: "#6b7280" }}>{t("externalLab.badge", { lab })}</span>
      {reportId != null && <>{" "}<a href="#" onClick={(e) => { e.preventDefault(); void open(e); }}>{t("externalLab.report")}</a></>}
      {" · "}
    </>
  );
}

const CONFORMING_STATUSES = new Set(["WithinLimits", "Absent"]);
const isConforming = (status: string | null) => !status || CONFORMING_STATUSES.has(status);

// A CFU count is a whole-number concept - a raw average can carry a long
// repeating decimal (e.g. readings that don't divide evenly), but there's
// no such thing as 0.67 of a colony. Round for display only; the
// stored/reported value (reportedResult) is the actual reported result.
function formatCfu(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return Math.round(value).toString();
}

// Same rule SummaryMatrix uses: a test is quantitative if it produced a
// CFU number anywhere (a single reading, or per-location counts),
// otherwise it's a qualitative detection call. Kept as its own copy here
// rather than importing SummaryMatrix's - that component is already
// reviewed and working, and this is a small, pure, one-line check.
function isQuantitative(test: TestOrderSummaryDetail): boolean {
  return test.countTestReadings.length > 0 || test.locations.some((l) => l.cfuResult !== null);
}

// Every card this dispatcher can't classify (neither locations, a count
// reading, nor a pathogen chain - a plain single Result) still needs a
// home: DetectionTestCard's bare-fallback branch covers it, since a bare
// result is conceptually a qualitative call too ("the recorded value"),
// never a computed CFU.
function ReportPhotoThumb({
  photo,
  index,
  onSelect
}: {
  photo: EvidencePhotoItem;
  index: number;
  onSelect: (p: EvidencePhotoItem) => void;
}) {
  const { t } = useTranslation();
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;
    evidencePhotoService
      .fetchThumbBlob(photo.id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setThumbUrl(createdUrl);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photo.id]);

  const alt = photo.caption || t("photos.thumbnailAlt", { step: photo.stepName ?? "", index: index + 1 });
  return (
    <div
      className={photo.voidedAtUtc ? "no-print" : undefined}
      style={{
        display: "inline-flex",
        flexDirection: "column",
        gap: 4,
        padding: 4,
        border: "1px solid var(--color-border)",
        borderRadius: 6,
        opacity: photo.voidedAtUtc ? 0.65 : 1
      }}
    >
      <button
        type="button"
        onClick={() => onSelect(photo)}
        aria-label={t("photos.viewPhotoAria", { label: alt })}
        style={{
          padding: 0,
          border: "none",
          background: "transparent",
          cursor: "pointer",
          width: 56,
          height: 56,
          overflow: "hidden",
          borderRadius: 4
        }}
      >
        {thumbUrl ? (
          <img src={thumbUrl} alt={alt} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        ) : (
          <span style={{ fontSize: 11 }}>#{photo.id}</span>
        )}
      </button>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", fontSize: 10 }}>
        {photo.addedLater && (
          <span style={{ padding: "1px 4px", borderRadius: 3, background: "#FEF3C7", color: "#92400E" }}>
            {t("photos.addedLaterBadge")}
          </span>
        )}
        {photo.voidedAtUtc && (
          <span style={{ padding: "1px 4px", borderRadius: 3, background: "#F3F4F6", color: "#4B5563" }}>
            {t("photos.voidedBadge")}
          </span>
        )}
      </div>
    </div>
  );
}

function ReportPhotoStrip({ photos, timeZone }: { photos: EvidencePhotoItem[]; timeZone?: string }) {
  const [viewing, setViewing] = useState<EvidencePhotoItem | null>(null);
  if (photos.length === 0) return null;
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
      {photos.map((p, i) => (
        <ReportPhotoThumb key={p.id} photo={p} index={i} onSelect={setViewing} />
      ))}
      <PhotoViewer open={Boolean(viewing)} photo={viewing} onClose={() => setViewing(null)} timeZone={timeZone} />
    </div>
  );
}

export function TestResultCard({
  test,
  showSop,
  labTimeZoneId,
  sopCaptureStartDateUtc,
  photos
}: {
  test: TestOrderSummaryDetail;
  showSop?: boolean;
  labTimeZoneId?: string;
  sopCaptureStartDateUtc?: string | null;
  photos?: EvidencePhotoItem[];
}) {
  const { t } = useTranslation("testingWorkspace");
  const resultCard = test.analysis
    ? <AnalysisCard test={test} />
    : isQuantitative(test)
    ? <CountTestCard test={test} photos={photos} labTimeZoneId={labTimeZoneId} />
    : <DetectionTestCard test={test} photos={photos} labTimeZoneId={labTimeZoneId} />;
  return (
    <>
      {resultCard}
      {(showSop || test.sopCapture) && <SopMethodDetails sopCapture={test.sopCapture} newerSopRevision={test.newerSopRevision} sopCaptureStartDateUtc={sopCaptureStartDateUtc} timeZone={labTimeZoneId} />}
      {test.competencyOverrides?.map((override, index) => {
        const meaning = override.meaning === "Competency override"
          ? t("sampleSummary.testResults.competencyOverride")
          : override.meaning;
        return (
          <div className="signature-card" key={index}>
            <div className="sig-meaning">{meaning} · {t("sampleSummary.testResults.overrideAnalyst", { analyst: override.analystName })}</div>
            <div className="sig-name">{override.grantedByFullName}</div>
            <div className="sig-time">{dt(override.grantedAtUtc)}</div>
            <div className="sig-comment">{override.reason}</div>
            {override.endedAtUtc && <div className="sig-time">{t("sampleSummary.testResults.overrideEnded")}: {dt(override.endedAtUtc)}</div>}
          </div>
        );
      })}
    </>
  );
}

// Generic TestAnalysis: headline parameter results, conditions, and per-parameter raw readings.
export function AnalysisCard({ test }: { test: TestOrderSummaryDetail }) {
  const { t } = useTranslation("testingWorkspace");
  const a = test.analysis!;
  const hasException = !test.isSuperseded && a.parameterResults.some((p) => !isConforming(p.comparisonStatus));
  const tone = test.isSuperseded ? "is-neutral" : hasException ? "is-danger" : "";
  const summaryBadge = test.isSuperseded
    ? "Superseded"
    : `${a.parameterResults.length} parameter${a.parameterResults.length === 1 ? "" : "s"} · ${hasException ? "Out of Limits" : "Within Limits"}`;

  const titration = a.analysisType === "Titration" ? parseTitrationSnapshot(a.conditionsJson) : null;
  const conditionsDisplay = titration
    ? [
        titration.titrantCode ? `Titrant: ${titration.titrantCode}` : null,
        titration.factor != null ? `Factor used: ${titration.factor.toFixed(4)}${titration.factorState ? ` (${humanize(titration.factorState)})` : ""}` : null,
        titration.warnings.length > 0 ? `Warnings: ${titration.warnings.join("; ")}` : null,
        titration.dueTitrantAcknowledgement?.justification
          ? `Due titrant acknowledged: ${titration.dueTitrantAcknowledgement.justification}`
          : null
      ].filter(Boolean).join(" · ") || null
    : formatAnalysisConditions(a.conditionsJson);

  return (
    <CollapsibleTestCard
      icon={test.isSuperseded ? <DotIcon /> : hasException ? <CrossIcon /> : <CheckIcon />}
      iconTone={tone}
      title={`${test.testCode}: ${test.testDisplayName}`}
      subtitle={
        <>
          {test.isSuperseded && <strong>Superseded by retest · </strong>}
          {test.outsourcedToLab && <ExternalLabSubtitle lab={test.outsourcedToLab} reportId={externalReportId(a)} />}
          {a.equipmentCode ? `Instrument: ${a.equipmentCode} · ` : ""}
          Analysed: {dt(a.analysedAt)}
          {test.provenanceSummary && test.provenanceSummary.manualCount > 0 && (
            <> · <strong>{t("review.manualEntriesCount", { ns: "instruments", count: test.provenanceSummary.manualCount })}</strong></>
          )}
        </>
      }
      badgeText={summaryBadge}
      badgeTone={tone}
      defaultOpen={hasException}
      isSuperseded={test.isSuperseded}
    >
      <div className="location-table-wrap" style={{ border: "1px solid var(--color-border)", borderRadius: 8, marginBottom: 12 }}>
        <table className="location-table">
          <thead>
            <tr>
              <th>Parameter</th>
              <th>Reported</th>
              <th>Unit</th>
              <th>Spec Limit</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {a.parameterResults.map((p, idx) => {
              const flags = [p.overRange ? ">Range" : null, p.belowLoq ? "<LOQ" : null].filter(Boolean).join(", ");
              return (
                <tr key={p.id || idx}>
                  <td className="loc-name">{p.parameterName}</td>
                  <td className="loc-reported" style={{ fontWeight: 600 }}>
                    {withoutUnit(p.reportedDisplay, p.unit)}
                    {flags ? ` [${flags}]` : ""}
                  </td>
                  <td>{p.unit ?? "—"}</td>
                  <td className="loc-limits">{p.specLimit ?? "—"}</td>
                  <td>
                    {p.comparisonStatus ? (
                      <span className="location-status-chip" style={{ background: LOCATION_STATUS_COLOR[p.comparisonStatus] ?? "#6b7280" }}>
                        {humanize(p.comparisonStatus)}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <SecondaryToggle label={`Show analysis details and raw readings (${a.parameterResults.length} parameter${a.parameterResults.length === 1 ? "" : "s"})`}>
        <div className="plate-readings" style={{ border: "1px solid var(--color-border)", borderRadius: 8, marginTop: 8 }}>
          <div className="plate-meta">
            <span>Instrument: <strong>{a.equipmentCode ? `${a.equipmentCode}${a.equipmentName ? ` (${a.equipmentName})` : ""}` : (a.equipmentName ?? "—")}</strong></span>
            <span>Analysed: <strong className="mono">{dt(a.analysedAt)}</strong></span>
            {a.unitAmount !== null && (
              <span>Unit Amount: <strong>{a.unitAmount}</strong></span>
            )}
            {conditionsDisplay && (
              <span style={{ gridColumn: "span 2" }}>Conditions: <strong>{conditionsDisplay}</strong></span>
            )}
            {a.comment && (
              <span style={{ gridColumn: "span 2" }}>Comment: <strong>{a.comment}</strong></span>
            )}
            <span>Entered by: <strong>{a.enteredByName ?? "—"}</strong></span>
            <span>Entered at: <strong className="mono">{dt(a.enteredAt)}</strong></span>
          </div>

          {a.analysisType === "HplcMethodAssay" &&
            hplcPanelResults(a.parameterResults).map((p) => (
              <HplcReviewPanel
                key={`hplc-review-${p.id}`}
                parameter={p}
                testOrderId={a.testOrderId}
              />
            ))}

          {(a.analysisType === "IcpMethodAssay" || a.parameterResults.some((p) => isIcpCalculation(p.calculationJson))) &&
            a.parameterResults
              .filter((p) => isIcpCalculation(p.calculationJson) || a.analysisType === "IcpMethodAssay")
              .map((p) => (
                <IcpReviewPanel
                  key={`icp-review-${p.id}`}
                  parameter={p}
                  testOrderId={a.testOrderId}
                />
              ))}

          {(a.analysisType === "UvSpectrophotometry" || a.parameterResults.some((p) => isUvCalculation(p.calculationJson))) &&
            a.parameterResults
              .filter((p) => isUvCalculation(p.calculationJson) || a.analysisType === "UvSpectrophotometry")
              .map((p) => (
                <UvReviewPanel
                  key={`uv-review-${p.id}`}
                  parameter={p}
                  testOrderId={a.testOrderId}
                />
              ))}

          {a.analysisType !== "HplcMethodAssay" && a.analysisType !== "IcpMethodAssay" && a.analysisType !== "UvSpectrophotometry" && a.parameterResults.map((p, idx) => {
            if (!p.readings || p.readings.length === 0 || isIcpCalculation(p.calculationJson) || isUvCalculation(p.calculationJson)) return null;
            const isVessel = p.readings.some((r) => r.kind === "Vessel");
            const isDisintegration = a.analysisType === "Disintegration";
            const isWeightVariation = a.analysisType === "WeightVariation";
            const isTitrationRun = a.analysisType === "Titration";
            const isTablet = isWeightVariation && p.readings.every((r) => r.value2 == null);
            const hasStage = p.readings.some((r) => r.stage !== null && r.stage !== undefined);
            const hasTimePoint = !isDisintegration && !isWeightVariation && p.readings.some((r) => r.timePointMinutes !== null && r.timePointMinutes !== undefined);
            const hasValue1 = p.readings.some((r) => (r.value1 !== null && r.value1 !== undefined) || (isDisintegration && r.text !== null && r.text !== undefined && r.text !== ""));
            const hasValue2 = !isTablet && p.readings.some((r) => r.value2 !== null && r.value2 !== undefined);
            const hasValue3 = p.readings.some((r) => r.value3 !== null && r.value3 !== undefined);
            const hasText = !isDisintegration && !isWeightVariation && p.readings.some((r) => r.text !== null && r.text !== undefined && r.text !== "");
            const hasComputed = !isDisintegration && !isTablet && p.readings.some((r) => r.computedValue !== null && r.computedValue !== undefined);
            const hasPassed = p.readings.some((r) => r.passed !== null && r.passed !== undefined);
            const hasSourceCol =
              Boolean(test.provenanceSummary?.entries?.length) &&
              p.readings.some((r) => findReadingProvenances(test.provenanceSummary, a.analysisType, r).length > 0);

            return (
              <div key={p.id || idx} style={{ marginTop: 12 }}>
                <div className="plate-readings-label">
                  Readings · {p.parameterName}
                </div>
                <div className="location-table-wrap" style={{ border: "1px solid var(--color-border)", borderRadius: 6, marginTop: 4 }}>
                  <table className="location-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        {hasStage && <th>Stage</th>}
                        {hasTimePoint && <th>Time Point (min)</th>}
                        {hasValue1 && (
                          <th>
                            {isVessel
                              ? "Peak Area"
                              : isDisintegration
                              ? "Time (min)"
                              : isWeightVariation
                              ? (isTablet ? "Weight (mg)" : "Gross (mg)")
                              : isTitrationRun
                              ? "Sample weight (mg)"
                              : "Value 1"}
                          </th>
                        )}
                        {hasValue2 && <th>{isWeightVariation ? "Shell (mg)" : isTitrationRun ? "Titrant volume (mL)" : "Value 2"}</th>}
                        {hasValue3 && <th>{isWeightVariation ? "Deviation %" : isTitrationRun ? "Corrected volume (mL)" : "Value 3"}</th>}
                        {hasText && <th>Text</th>}
                        {hasComputed && <th>{isVessel ? "% Dissolved" : isWeightVariation ? "Net (mg)" : isTitrationRun ? "Result" : "Computed"}</th>}
                        {hasPassed && <th>Passed</th>}
                        {hasSourceCol && <th>{t("review.sourceHeader", { ns: "instruments" })}</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {p.readings.map((r, rIdx) => {
                        const rowProvs = hasSourceCol
                          ? findReadingProvenances(test.provenanceSummary, a.analysisType, r)
                          : [];
                        return (
                        <tr key={r.id || rIdx}>
                          <td>{r.index}</td>
                          {hasStage && <td>{r.stage != null ? (isVessel || isDisintegration || isWeightVariation ? `S${r.stage}` : String(r.stage)) : "—"}</td>}
                          {hasTimePoint && <td>{r.timePointMinutes !== null ? String(r.timePointMinutes) : "—"}</td>}
                          {hasValue1 && <td>{r.value1 !== null ? String(r.value1) : (isDisintegration && r.text ? r.text : "—")}</td>}
                          {hasValue2 && <td>{r.value2 !== null ? String(r.value2) : "—"}</td>}
                          {hasValue3 && <td>{r.value3 !== null ? (isWeightVariation ? `${Number(r.value3).toFixed(2)} %` : String(r.value3)) : "—"}</td>}
                          {hasText && <td>{r.text ?? "—"}</td>}
                          {hasComputed && <td>{r.computedValue !== null ? (isVessel ? `${r.computedValue} %` : isTitrationRun ? r.computedValue.toFixed(decimalsOf(p.reportedDisplay)) : String(r.computedValue)) : "—"}</td>}
                          {hasPassed && (
                            <td>
                              {r.passed === null || r.passed === undefined ? "—" : r.passed ? "Pass" : "Fail"}
                            </td>
                          )}
                          {hasSourceCol && (
                            <td>
                              {rowProvs.length > 0 ? (
                                <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                                  {rowProvs.map((prov, pIdx) => (
                                    <SourceBadge key={pIdx} provenance={prov} />
                                  ))}
                                </span>
                              ) : (
                                <SourceBadge provenance={null} />
                              )}
                            </td>
                          )}
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      </SecondaryToggle>
    </CollapsibleTestCard>
  );
}

function subtitle(test: TestOrderSummaryDetail, incubation: IncubationDetail | undefined) {
  return (
    <>
      {test.isSuperseded && <strong>Superseded by retest · </strong>}
      {incubation ? `Step: ${humanize(incubation.stepName)}` : `Step: ${humanize(test.currentStep)}`}
      {incubation?.mediaLotNumber ? ` · Media lot: ${incubation.mediaLotNumber}` : ""}
    </>
  );
}

// Shared by both card types - identical markup/data to the original
// always-expanded incubation loop, just relocated behind the "Show
// incubation stage details" toggle instead of always being on screen.
function IncubationStages({ incubations }: { incubations: IncubationDetail[] }) {
  return (
    <>
      {incubations.map((inc, i) => {
        const isStage1Transferred = inc.stageNumber === 1 && (incubations.length > 1 || !!inc.transferredAt || !!inc.transferredByName);
        const isStage2 = inc.stageNumber === 2;
        const stageTitle = isStage1Transferred
          ? `Stage 1 Incubation · ${humanize(inc.stepName)}`
          : isStage2
          ? `Stage 2 Incubation · ${humanize(inc.stepName)}`
          : `Incubation · ${humanize(inc.stepName)}`;

        return (
          <div key={i} style={{ borderTop: i > 0 ? "1px solid var(--color-border)" : undefined, marginTop: i > 0 ? 8 : 0 }}>
            {incubations.length > 1 && (
              <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "var(--color-text-tertiary)", marginBottom: 6 }}>
                {stageTitle}
              </div>
            )}
            <div className="incubation-row" style={{ border: "1px solid var(--color-border)", borderRadius: 8 }}>
              <div className="incubation-item">
                <div className="inc-label">Media Lot</div>
                <div className="inc-value">{inc.mediaLotNumber ? `${inc.mediaLotNumber} (${inc.mediaMaterialName ?? "—"})` : "—"}</div>
              </div>
              <div className="incubation-item">
                <div className="inc-label">Incubator</div>
                <div className="inc-value">{inc.incubatorName ?? "—"}</div>
              </div>
              <div className="incubation-item">
                <div className="inc-label">Temperature</div>
                <div className="inc-value">{inc.temperature ?? "—"}</div>
              </div>
              <div className="incubation-item">
                <div className="inc-label">Duration</div>
                <div className="inc-value">{inc.duration ?? "—"}</div>
              </div>
              <div className="incubation-item">
                <div className="inc-label">Started At</div>
                <div className="inc-value mono">{dt(inc.startedAt)}{inc.startedByName ? ` · ${inc.startedByName}` : ""}</div>
              </div>
              {isStage1Transferred ? (
                <>
                  <div className="incubation-item">
                    <div className="inc-label">Transferred At</div>
                    <div className="inc-value mono">{dt(inc.transferredAt ?? inc.completedAt)}</div>
                  </div>
                  <div className="incubation-item">
                    <div className="inc-label">Transferred By</div>
                    <div className="inc-value">{inc.transferredByName ?? "—"}</div>
                  </div>
                </>
              ) : (
                <>
                  <div className="incubation-item">
                    <div className="inc-label">Completed At</div>
                    <div className="inc-value mono">{dt(inc.completedAt)}</div>
                  </div>
                  <div className="incubation-item">
                    <div className="inc-label">Completed By</div>
                    <div className="inc-value">{inc.completedByName ?? "—"}</div>
                  </div>
                </>
              )}
              {inc.outcome && (
                <div className="incubation-item" style={{ gridColumn: "span 2" }}>
                  <div className="inc-label">Outcome</div>
                  <div className="inc-value">{inc.outcome}</div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}

// Unchanged from the original location-table markup - just relocated
// behind the "Show full location table" toggle (decision A) instead of
// always rendering, so every column (Limits, CFU, Reported Result,
// Status, Entered By) stays reachable.
function FullLocationTable({ locations }: { locations: SampleLocationDetail[] }) {
  // Unit comes from the location data (set at result-entry time) - EM/
  // After Cleaning/Water mix CFU/plate/4 hours, CFU/25 cm2, and CFU/mL
  // depending on sampling method, never a single assumed "CFU".
  const unit = locations.find((l) => l.unit)?.unit ?? "CFU";
  return (
    <div className="location-table-wrap" style={{ border: "1px solid var(--color-border)", borderRadius: 8 }}>
      <table className="location-table">
        <thead>
          <tr>
            <th>Location</th>
            <th>Limits (Alert/Action/Spec)</th>
            <th>{unit}</th>
            <th>Reported Result</th>
            <th>Status</th>
            <th>Entered By</th>
          </tr>
        </thead>
        <tbody>
          {locations.map((l, i) => (
            <tr key={i}>
              <td className="loc-name">{l.locationName}{l.gradeClassification ? ` (${l.gradeClassification})` : ""}</td>
              <td className="loc-limits">{l.alertLimit ?? "—"} / {l.actionLimit ?? "—"} / {l.specLimit ?? "—"}</td>
              <td className="loc-cfu">{formatCfu(l.cfuResult)}</td>
              <td className="loc-reported">{l.reportedResult ?? "—"}</td>
              <td>
                {l.status && (
                  <span className="location-status-chip" style={{ background: LOCATION_STATUS_COLOR[l.status] ?? "#6b7280" }}>
                    {humanize(l.status)}
                  </span>
                )}
              </td>
              <td>{l.enteredByName ? <>{l.enteredByName}<br /><span style={{ color: "var(--color-text-quaternary)", fontSize: 12 }}>{dt(l.enteredAt)}</span></> : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CardFooter({ enteredBy, enteredAt }: { enteredBy: string | null | undefined; enteredAt: string | null | undefined }) {
  return (
    <div style={{ fontSize: 12, color: "var(--color-text-tertiary)", marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--color-border)" }}>
      {enteredBy ? <>Entered by <strong style={{ color: "var(--color-text-primary)" }}>{enteredBy}</strong> · {dt(enteredAt)}</> : "No result recorded yet"}
    </div>
  );
}

// Qualitative tests: a per-location Detected/Absent batch (BCC, E.coli,
// ...), a single pathogen observation chain (no locations), or a bare
// single Result with neither - covers every non-quantitative shape the
// original TestCard handled.
function DetectionTestCard({
  test,
  photos = [],
  labTimeZoneId
}: {
  test: TestOrderSummaryDetail;
  photos?: EvidencePhotoItem[];
  labTimeZoneId?: string;
}) {
  const { t } = useTranslation("testingWorkspace");
  const cardPhotos = [
    ...test.pathogenObservations.flatMap((obs) => matchPathogenObservationPhotos(photos, test, obs)),
    ...test.biochemicalResults.flatMap((bio) => matchBiochemicalPhotos(photos, bio)),
    ...test.locations.flatMap((loc) => matchLocationPhotos(photos, loc))
  ].filter((p, idx, arr) => arr.findIndex((x) => x.id === p.id) === idx);
  const incubation = test.incubations[test.incubations.length - 1];
  const lastResult = test.results[test.results.length - 1];
  const hasLocations = test.locations.length > 0;

  const nonConformingLocation = test.locations.some((l) => !isConforming(l.status));
  // Biochemical identification's explicit Detected/Not-Detected call is
  // authoritative when present - it overrides the selective-plating
  // morphology alone, the same override applied on the backend (see
  // ReportDocumentMapper.ToTestCard). A chain can show GrowthConforming at
  // selective plating and still resolve to absent once biochemical testing
  // rules the organism out.
  const lastBiochemical = test.biochemicalResults[test.biochemicalResults.length - 1];
  const detected = lastBiochemical?.organismDetected
    ?? test.pathogenObservations.some((p) => p.observation === "GrowthConforming");
  const hasException = !test.isSuperseded && (detected || nonConformingLocation);
  const tone = test.isSuperseded ? "is-neutral" : hasException ? "is-danger" : "";

  const exceptionCount = test.locations.filter((l) => !isConforming(l.status)).length;
  const badgeText = test.isSuperseded
    ? "Superseded"
    : hasLocations
    ? (exceptionCount > 0 ? `${exceptionCount} exception${exceptionCount === 1 ? "" : "s"}` : "Within limits")
    : humanize(test.pathogenObservations.length > 0 ? (detected ? "Detected" : "Absent") : test.status);

  const enteredBy = lastResult?.enteredByName
    ?? test.pathogenObservations[test.pathogenObservations.length - 1]?.observedByName
    ?? test.locations[test.locations.length - 1]?.enteredByName;
  const enteredAt = lastResult?.enteredAt
    ?? test.pathogenObservations[test.pathogenObservations.length - 1]?.observedAt
    ?? test.locations[test.locations.length - 1]?.enteredAt;

  return (
    <CollapsibleTestCard
      icon={test.isSuperseded ? <DotIcon /> : hasException ? <CrossIcon /> : <CheckIcon />}
      iconTone={tone}
      title={`${test.testCode}: ${test.testDisplayName}`}
      subtitle={subtitle(test, incubation)}
      locationCount={hasLocations ? test.locations.length : undefined}
      badgeText={badgeText}
      badgeTone={tone}
      defaultOpen={hasException}
      isSuperseded={test.isSuperseded}
    >
      {/* Independent of hasLocations - mirrors the original markup,
          which rendered this whenever a pathogen chain existed, whether
          or not per-location results were also present. */}
      {test.pathogenObservations.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          {test.pathogenObservations
            .slice()
            .sort((a, b) => a.stepOrder - b.stepOrder)
            .map((p, i) => (
              <div key={i} style={{ fontSize: 12, display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                <span style={{ color: "var(--color-text-tertiary)" }}>{p.stepName}</span>
                <span>
                  <strong>{pathogenObservationLabel(p.observation, t)}</strong>
                  <span style={{ color: "var(--color-text-quaternary)" }}> · {p.observedByName} · {dt(p.observedAt)}</span>
                </span>
              </div>
            ))}
        </div>
      )}

      {test.biochemicalResults.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          {test.biochemicalResults.map((b, i) => (
            <div key={i} style={{ fontSize: 12, padding: "4px 0" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--color-text-tertiary)" }}>{b.stepName}</span>
                <span>
                  <strong>{b.organismDetected === true ? "Detected" : b.organismDetected === false ? "Not Detected" : "Undetermined"}</strong>
                  <span style={{ color: "var(--color-text-quaternary)" }}> · {b.submittedByName} · {dt(b.submittedAt)}</span>
                </span>
              </div>
              <div style={{ color: "var(--color-text-tertiary)", marginTop: 2 }}>{b.biochemicalResultText}</div>
            </div>
          ))}
        </div>
      )}

      {!!test.identifiedOrganisms?.length && <ReportOrganisms names={test.identifiedOrganisms} />}

      {!hasLocations && test.pathogenObservations.length === 0 && lastResult && (
        <div style={{ fontSize: 13, marginBottom: 12 }}>
          <strong>{lastResult.interpretedValue ?? lastResult.rawValue}</strong>
        </div>
      )}

      {test.incubations.length > 0 && (
        <SecondaryToggle label={`Show incubation stage details${test.incubations.length > 1 ? ` (${test.incubations.length} stages)` : ""}`}>
          <IncubationStages incubations={test.incubations} />
        </SecondaryToggle>
      )}
      {hasLocations && (
        <SecondaryToggle
          label="Show full location table"
          collapsedContent={
            <div className="result-pills">
              {test.locations.map((l, i) => {
                const conform = isConforming(l.status);
                return (
                  <span key={i} className={`result-pill ${conform ? "" : "is-danger"}`}>
                    {l.locationName} {conform ? "✓" : "✗"}
                  </span>
                );
              })}
            </div>
          }
        >
          <FullLocationTable locations={test.locations} />
          <LocationIsolates locations={test.locations} />
        </SecondaryToggle>
      )}

      <ReportPhotoStrip photos={cardPhotos} timeZone={labTimeZoneId} />

      <CardFooter enteredBy={enteredBy} enteredAt={enteredAt} />
    </CollapsibleTestCard>
  );
}

// Quantitative tests: a per-location CFU batch (TAMC-Water) or a single
// CountTestReading with plate-count/dilution/average detail (plain
// TAMC/TYMC, no locations).
function CountTestCard({
  test,
  photos = [],
  labTimeZoneId
}: {
  test: TestOrderSummaryDetail;
  photos?: EvidencePhotoItem[];
  labTimeZoneId?: string;
}) {
  const reading = test.countTestReadings[test.countTestReadings.length - 1];
  const cardPhotos = [
    ...test.countTestReadings.flatMap((r) => matchCountReadingPhotos(photos, r)),
    ...test.locations.flatMap((loc) => matchLocationPhotos(photos, loc))
  ].filter((p, idx, arr) => arr.findIndex((x) => x.id === p.id) === idx);
  const incubation = test.incubations[test.incubations.length - 1];
  const hasLocations = test.locations.length > 0;

  const outOfSpec = reading?.status === "OutOfSpecification";
  const nonConformingLocation = test.locations.some((l) => !isConforming(l.status));
  const hasException = !test.isSuperseded && (outOfSpec || nonConformingLocation);
  const tone = test.isSuperseded ? "is-neutral" : hasException ? "is-danger" : "";

  const exceptionCount = test.locations.filter((l) => !isConforming(l.status)).length;
  const badgeText = test.isSuperseded
    ? "Superseded"
    : hasLocations
    ? (exceptionCount > 0 ? `${exceptionCount} exception${exceptionCount === 1 ? "" : "s"}` : "Within limits")
    : humanize(reading?.status ?? test.status);

  const enteredBy = reading?.enteredByName ?? test.locations[test.locations.length - 1]?.enteredByName;
  const enteredAt = reading?.enteredAt ?? test.locations[test.locations.length - 1]?.enteredAt;

  return (
    <CollapsibleTestCard
      icon={test.isSuperseded ? <DotIcon /> : hasException ? <CrossIcon /> : <CheckIcon />}
      iconTone={tone}
      title={`${test.testCode}: ${test.testDisplayName}`}
      subtitle={subtitle(test, incubation)}
      locationCount={hasLocations ? test.locations.length : undefined}
      badgeText={badgeText}
      badgeTone={tone}
      defaultOpen={hasException}
      isSuperseded={test.isSuperseded}
    >
      {test.incubations.length > 0 && (
        <SecondaryToggle label={`Show incubation stage details${test.incubations.length > 1 ? ` (${test.incubations.length} stages)` : ""}`}>
          <IncubationStages incubations={test.incubations} />
          {reading && (
            <div className="plate-readings" style={{ border: "1px solid var(--color-border)", borderRadius: 8, marginTop: 8 }}>
              <div className="plate-readings-label">plate readings</div>
              <div className="plate-stats">
                <div className="plate-stat">
                  <div className="stat-label">Plate count</div>
                  <div className="stat-value">{reading.plateReadings}</div>
                </div>
                <div className="plate-stat">
                  <div className="stat-label">Dilution</div>
                  <div className="stat-value">{reading.dilutionFactor}</div>
                </div>
                <div className="plate-stat">
                  <div className="stat-label">Average</div>
                  <div className="stat-value">{formatCfu(reading.average)}</div>
                </div>
                <div className="plate-stat">
                  <div className="stat-label">Calculated</div>
                  <div className="stat-value">{formatCfu(reading.calculatedResult)}</div>
                </div>
              </div>
              <div className="plate-meta">
                <span>Reported: <strong>{reading.reportedResult}</strong></span>
                <span>Limits (alert/action/spec): <strong>{reading.alertLimit ?? "—"} / {reading.actionLimit ?? "—"} / {reading.specLimit ?? "—"}</strong></span>
                <span>Entered by: <strong>{reading.enteredByName}</strong></span>
                <span>Entered at: <strong className="mono">{dt(reading.enteredAt)}</strong></span>
              </div>
            </div>
          )}
        </SecondaryToggle>
      )}
      {hasLocations && (
        <SecondaryToggle
          label="Show full location table"
          collapsedContent={
            <div className="result-pills">
              {test.locations.map((l, i) => {
                const conform = isConforming(l.status);
                const value = formatCfu(l.cfuResult ?? l.calculatedResult);
                return (
                  <span key={i} className={`result-pill ${conform ? "" : "is-danger"}`}>
                    {l.locationName}: {value} {l.unit ?? "CFU"}
                  </span>
                );
              })}
            </div>
          }
        >
          <FullLocationTable locations={test.locations} />
          <LocationIsolates locations={test.locations} />
        </SecondaryToggle>
      )}

      <ReportPhotoStrip photos={cardPhotos} timeZone={labTimeZoneId} />

      <CardFooter enteredBy={enteredBy} enteredAt={enteredAt} />
    </CollapsibleTestCard>
  );
}
