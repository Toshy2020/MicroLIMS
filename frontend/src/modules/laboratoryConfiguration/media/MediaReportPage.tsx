import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { apiClient } from "../../../services/apiClient";
import { reportStyles } from "../../testingWorkspace/reportStyles";
import {
  CheckIcon, CrossIcon, DotIcon, humanize, dt, d,
  SignatureSection, EventTimelineSection, ArchivedCopiesSection, ReportFooter, PrintButton
} from "../../testingWorkspace/reportPrimitives";
import { ArchivedRecordsService, ArchivedRecordSummary } from "../../testingWorkspace/services/ArchivedRecordsService";
import { MediaSummary, MediaChallengeSummary } from "./types/mediaSummaryTypes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { PrintTypography } from "../../../theme/PrintTypography";
import { SourceBadge } from "../../../components/instruments";
import { lightTheme } from "../../../theme";

function releaseTone(s: MediaSummary): "" | "is-danger" | "is-warning" | "is-neutral" {
  if (s.status === "OutOfStock") return "is-neutral";
  if (s.isReleasedForUse) return "";
  if (s.approvalStatus === "Rejected" || s.status === "QuarantineFailed") return "is-danger";
  if (s.evaluation?.outcome === "Conform") return "is-warning";
  return "is-neutral";
}

function releaseLabel(s: MediaSummary): string {
  if (s.status === "OutOfStock") return "Out of Stock";
  if (s.isReleasedForUse) return "Released for use";
  if (s.approvalStatus === "Rejected" || s.status === "QuarantineFailed") return "Rejected";
  if (s.evaluation?.outcome === "Conform") return "Awaiting release approval";
  if (s.evaluation?.outcome === "NonConform") return "Evaluation failed";
  return "Pending evaluation";
}

export function MediaReportPage() {
  const { id } = useParams();
  const [summary, setSummary] = useState<MediaSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [archivedCopies, setArchivedCopies] = useState<ArchivedRecordSummary[]>([]);
  const [archivedCopiesError, setArchivedCopiesError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    apiClient.get(`/media/${id}/summary`)
      .then((r) => setSummary(r.data.data))
      .catch((e) => setError(e?.response?.data?.message ?? "Failed to load the media lot record."));
    ArchivedRecordsService.getForEntity("Media", Number(id))
      .then(setArchivedCopies)
      .catch(() => setArchivedCopiesError("The archived copies of this record could not be loaded. Reload the page to try again."));
  }, [id]);

  useEffect(() => {
    if (summary) document.title = `Media Lot Record - ${summary.lotNumber}`;
  }, [summary]);

  if (error) return <PinnedLightTheme><div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: lightTheme.palette.error.main }}>{error}</div></PinnedLightTheme>;
  if (!summary) return <PinnedLightTheme><div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: lightTheme.palette.text.secondary }}>Loading record…</div></PinnedLightTheme>;

  const s = summary;
  const tone = releaseTone(s);

  return (
    <PinnedLightTheme>
    <div className="report-root">
      <style>{reportStyles}</style>

      <PrintTypography>
      <div className="report-wrapper">
        <div className="report-header">
          <div className="report-header-left">
            <div className="label">media lot record</div>
            <div className="sample-id">{s.lotNumber}</div>
            <div className="subtitle">{humanize(s.mediaClass)} · {s.materialName}</div>
          </div>
          <div className="report-header-right">
            <div className={`status-badge ${tone}`}>
              {s.isReleasedForUse ? <CheckIcon /> : tone === "is-danger" ? <CrossIcon /> : <DotIcon />}
              {releaseLabel(s)}
            </div>
            <div className="header-date">Prepared {dt(s.preparedAt)}</div>
          </div>
        </div>

        <div className="two-col-grid">
          <div className="section-card">
            <div className="section-label">lot identity</div>
            <div className="data-grid">
              <span className="key">Lot number</span><span className="value mono">{s.lotNumber}</span>
              <span className="key">Media class</span><span className="value">{humanize(s.mediaClass)}</span>
              <span className="key">Source material</span><span className="value">{s.materialName}</span>
              <span className="key">Manufacturer</span><span className="value">{s.manufacturerName || "—"}</span>
              <span className="key">Mfr. lot</span><span className="value mono">{s.manufacturerLot || "—"}</span>
              <span className="key">Expires</span><span className="value">{d(s.expiryDate)}</span>
            </div>
          </div>
          <div className="section-card">
            <div className="section-label">release status</div>
            <div className="data-grid">
              <span className="key">Inventory status</span><span className="value">{humanize(s.status)}</span>
              <span className="key">Approval</span><span className="value">{humanize(s.approvalStatus)}</span>
              <span className="key">Released</span><span className="value">{s.isReleasedForUse ? "Yes" : "No"}</span>
              <span className="key">Prepared by</span><span className="value">{s.preparedByName}</span>
              {s.approvedByName && (<><span className="key">Decided by</span><span className="value">{s.approvedByName}</span></>)}
              {s.approvedAt && (<><span className="key">Decided at</span><span className="value mono">{dt(s.approvedAt)}</span></>)}
            </div>
          </div>
        </div>

        <div className="section-card">
          <div className="section-label">preparation record</div>
          <div className="prep-grid">
            <div className="prep-item">
              <div className="prep-label">Weight / volume</div>
              <div className="prep-value">
                {s.totalWeight} g · {s.totalVolume}{" "}
                <SourceBadge provenance={s.totalWeightProvenance} />
              </div>
            </div>
            <div className="prep-item">
              <div className="prep-label">Autoclave</div>
              <div className="prep-value">{s.autoclaveName ?? "—"}</div>
              <div className="prep-sub">{s.autoclaveProgram || "—"} · {s.loadType || "—"}</div>
            </div>
            <div className="prep-item">
              <div className="prep-label">Cycle</div>
              <div className="prep-value">{s.temperature} °C · {s.cycleTime} min</div>
              <div className="prep-sub">Cycle no. {s.cycleNumber}</div>
            </div>
            <div className="prep-item">
              <div className="prep-label">pH</div>
              <div className="prep-value">
                {s.ph} <SourceBadge provenance={s.phProvenance} />
              </div>
              <div className="prep-sub">{dt(s.preparedAt)}</div>
            </div>
          </div>
        </div>

        {s.additives?.length > 0 && (
          <div className="section-card">
            <div className="section-label">additives</div>
            <div className="prep-grid">
              {s.additives.map((a, i) => (
                <div className="prep-item" key={i}>
                  <div className="prep-label">{a.kind === "StockLot" ? "Stock lot" : "Prepared solution"}</div>
                  <div className="prep-value">{a.name} ({a.code})</div>
                  <div className="prep-sub">{a.quantity} {a.unit}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div style={{ marginBottom: 24 }}>
          <div className="section-divider">
            <div className="section-label">media evaluation</div>
            <div className="line" />
          </div>
          {!s.evaluation ? (
            <div className="section-card"><span style={{ fontSize: 13, color: "var(--color-text-quaternary)" }}>No evaluation assigned.</span></div>
          ) : (
            <div className="test-card">
              <div className="test-header">
                <div className="test-header-left">
                  <div className={`test-icon ${s.evaluation.outcome === "NonConform" ? "is-danger" : s.evaluation.outcome ? "" : "is-neutral"}`}>
                    {s.evaluation.outcome === "NonConform" ? <CrossIcon /> : s.evaluation.outcome ? <CheckIcon /> : <DotIcon />}
                  </div>
                  <div>
                    <div className="test-title">{humanize(s.evaluation.evaluationType)}</div>
                    <div className="test-subtitle">
                      Assigned {dt(s.evaluation.assignedAt)}
                      {s.evaluation.completedByName ? ` · Completed by ${s.evaluation.completedByName}` : ""}
                    </div>
                  </div>
                </div>
                <div>
                  <div className={`test-result-value ${s.evaluation.outcome === "NonConform" ? "is-danger" : s.evaluation.outcome ? "" : "is-neutral"}`}>
                    {humanize(s.evaluation.outcome) ?? "—"}
                  </div>
                  <div className="test-result-unit">{humanize(s.evaluation.status)}</div>
                </div>
              </div>

              <div className="observation-row">
                {s.evaluation.challenges.length === 0 ? (
                  <span style={{ fontSize: 13, color: "var(--color-text-quaternary)" }}>
                    No challenge organisms configured for this material; the lot cannot conform until challenge specs exist.
                  </span>
                ) : s.evaluation.evaluationType === "GrowthPromotion" ? (
                  s.evaluation.challenges.map((c, i) => <GrowthPromotionCard key={i} c={c} lotNumber={s.lotNumber} />)
                ) : (
                  s.evaluation.challenges.map((c, i) => <ChallengeRow key={i} c={c} />)
                )}
              </div>

              <div className="test-footer">
                <span>
                  {s.evaluation.completedAt
                    ? <>Completed <strong>{dt(s.evaluation.completedAt)}</strong></>
                    : <>Evaluation in progress</>}
                </span>
                <span className={`pass-tag ${s.evaluation.outcome === "NonConform" ? "is-danger" : s.evaluation.outcome ? "" : "is-neutral"}`}>
                  {s.evaluation.outcome === "NonConform" ? <CrossIcon /> : s.evaluation.outcome ? <CheckIcon /> : <DotIcon />}
                  {humanize(s.evaluation.outcome ?? s.evaluation.status)}
                </span>
              </div>
            </div>
          )}
        </div>

        <EventTimelineSection events={s.timeline} />
        <SignatureSection signatures={s.signatures} />
        <ArchivedCopiesSection
          copies={archivedCopies}
          error={archivedCopiesError}
          onDownload={(archiveId, fileName) => ArchivedRecordsService.download(archiveId, fileName)}
        />
        <ReportFooter documentId={s.lotNumber} />
      </div>
      </PrintTypography>

      <PrintButton />
    </div>
    </PinnedLightTheme>
  );
}

// One card per organism for a GrowthPromotion evaluation - per the
// approved media-lot-organism-reorg mockup. Row 1: identity (organism,
// initial inoculum, cryovial). Row 2: old lot (the reference media the
// initial count came from, when tracked) -> this lot's own new count,
// recovery %, and the per-challenge Conform/Non-Conform call. Meta line:
// incubator/temperature/analyst/date. The other three evaluation types
// (Inhibition/Indication/EnrichmentCharacteristics) still render via the
// plain ChallengeRow below, unchanged.
function GrowthPromotionCard({ c, lotNumber }: { c: MediaChallengeSummary; lotNumber: string }) {
  const conforms = c.outcome !== "NonConform";
  const hasReferenceLot = Boolean(c.referenceMediaLabel);

  return (
    <div className="gp-card">
      <div className="gp-row1">
        <div className="gp-name">{c.organismName}</div>
        <div className="gp-inoc">
          Initial Inoculum: <b>{c.initialInoculum || "—"}</b>
        </div>
        {c.cryovialCode && <div className="gp-cryo">Cryovial {c.cryovialCode}</div>}
      </div>

      <div className="gp-row2">
        <div className="gp-lot-pill">
          <span className="lc">
            {hasReferenceLot ? c.referenceMediaLabel : <>— <span className="gp-flag">old lot code n/a</span></>}
          </span>
          <span className="lv">{c.oldMediaCount ?? "—"} CFU</span>
        </div>
        <span className="gp-arrow">→</span>
        <div className="gp-lot-pill">
          <span className="lc">{lotNumber}</span>
          <span className="lv">{c.newMediaCount ?? "—"} CFU</span>
        </div>
        {c.recoveryPercent !== null && (
          <span className={`gp-recovery ${conforms ? "" : "is-danger"}`}>{c.recoveryPercent}%</span>
        )}
        <div className={`gp-conform-badge ${conforms ? "" : "is-danger"}`}>
          {conforms ? <CheckIcon /> : <CrossIcon />}
          {conforms ? "Conform" : "Non-Conform"}
        </div>
      </div>

      <div className="gp-meta">
        {[c.incubatorName, c.temperature, c.readByName, c.readAt ? dt(c.readAt) : null].filter(Boolean).join(" · ")}
      </div>
    </div>
  );
}

// Which numbers matter depends on the evaluation type, so the row shows
// only the measurements that challenge actually produced.
function ChallengeRow({ c }: { c: MediaChallengeSummary }) {
  const detail: string[] = [];
  if (c.initialInoculum) detail.push(`Initial Inoculum: ${c.initialInoculum}`);
  if (c.recoveryPercent !== null) detail.push(`Recovery ${c.recoveryPercent}% (${c.oldMediaCount} → ${c.newMediaCount})`);
  if (c.referenceMediaLabel) detail.push(`Reference Lot: ${c.referenceMediaLabel}`);
  if (c.growthObserved !== null) detail.push(c.growthObserved ? "Growth observed" : "No growth");
  if (c.observedDescription) detail.push(`Observed: ${c.observedDescription}`);
  if (c.expectedDescription) detail.push(`Expected: ${c.expectedDescription}`);
  if (c.isTurbid !== null) detail.push(c.isTurbid ? "Turbid" : "Clear");

  return (
    <div className="observation-item">
      <span className="obs-step">
        {c.organismName}{c.challengeRole ? ` (${humanize(c.challengeRole)})` : ""}
        <span className="obs-meta">
          {c.cryovialCode ? ` · Cryovial ${c.cryovialCode}` : ""}
          {c.incubatorName ? ` · ${c.incubatorName}` : ""}
          {c.temperature ? ` · ${c.temperature}` : ""}
        </span>
      </span>
      <span>
        <strong>{humanize(c.outcome)}</strong>
        {detail.length > 0 && <span className="obs-meta"> · {detail.join(" · ")}</span>}
        {c.readByName && <span className="obs-meta"> · {c.readByName} · {dt(c.readAt)}</span>}
      </span>
    </div>
  );
}
