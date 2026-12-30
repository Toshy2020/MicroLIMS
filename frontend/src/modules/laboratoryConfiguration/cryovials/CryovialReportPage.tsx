import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { apiClient } from "../../../services/apiClient";
import { reportStyles } from "../../testingWorkspace/reportStyles";
import {
  CheckIcon, CrossIcon, DotIcon, humanize, dt, d,
  SignatureSection, EventTimelineSection, ArchivedCopiesSection, ReportFooter, PrintButton
} from "../../testingWorkspace/reportPrimitives";
import { ArchivedRecordsService, ArchivedRecordSummary } from "../../testingWorkspace/services/ArchivedRecordsService";
import { CryovialSummary } from "./types/cryovialSummaryTypes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { PrintTypography } from "../../../theme/PrintTypography";
import { lightTheme } from "../../../theme";
import { PrintLabelButton } from "../../../components/labels/PrintLabelButton";

function approvalTone(s: CryovialSummary): "" | "is-danger" | "is-warning" | "is-neutral" {
  if (s.isDestroyed || s.approvalStatus === "Rejected") return "is-danger";
  if (s.approvalStatus === "Approved") return "";
  return "is-warning";
}

// "ORG-001 (ATCC 8739)"; null when the batch has no reference strain.
function strainLine(s: CryovialSummary): string | null {
  if (!s.referenceOrganismCode) return null;
  const strain = [s.cultureCollection, s.strainNumber].filter(Boolean).join(" ");
  return strain ? `${s.referenceOrganismCode} (${strain})` : s.referenceOrganismCode;
}

function approvalLabel(s: CryovialSummary): string {
  if (s.approvalStatus === "Rejected") return "Rejected";
  if (s.isDestroyed) return "Destroyed";
  if (s.approvalStatus === "Approved") return "Approved for use";
  return "Awaiting approval";
}

export function CryovialReportPage() {
  const { id } = useParams();
  const [summary, setSummary] = useState<CryovialSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [archivedCopies, setArchivedCopies] = useState<ArchivedRecordSummary[]>([]);
  const [archivedCopiesError, setArchivedCopiesError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    apiClient.get(`/cryovials/${id}/summary`)
      .then((r) => setSummary(r.data.data))
      .catch((e) => setError(e?.response?.data?.message ?? "Failed to load the cryovial batch record."));
    ArchivedRecordsService.getForEntity("Cryovial", Number(id))
      .then(setArchivedCopies)
      .catch(() => setArchivedCopiesError("The archived copies of this record could not be loaded. Reload the page to try again."));
  }, [id]);

  useEffect(() => {
    if (summary) document.title = `Cryovial Batch Record - ${summary.code}`;
  }, [summary]);

  if (error) return <PinnedLightTheme><div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: lightTheme.palette.error.main }}>{error}</div></PinnedLightTheme>;
  if (!summary) return <PinnedLightTheme><div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: lightTheme.palette.text.secondary }}>Loading record…</div></PinnedLightTheme>;

  const s = summary;
  const tone = approvalTone(s);
  const depleted = s.vialsRemaining === 0;

  return (
    <PinnedLightTheme>
    <div className="report-root">
      <style>{reportStyles}</style>

      <div className="report-wrapper">
        <div className="report-header">
          <PrintTypography>
          <div className="report-header-left">
            <div className="label">cryovial batch record</div>
            <div className="sample-id">{s.code}</div>
            <div className="subtitle">{s.organismName} · {s.materialName}</div>
          </div>
          </PrintTypography>
          <div className="report-header-right">
            <PrintTypography>
            <div className={`status-badge ${tone}`}>
              {s.approvalStatus === "Approved" && !s.isDestroyed ? <CheckIcon /> : tone === "is-danger" ? <CrossIcon /> : <DotIcon />}
              {approvalLabel(s)}
            </div>
            <div className="header-date">Prepared {dt(s.preparedAt)}</div>
            </PrintTypography>
            <div className="no-print" style={{ marginTop: 8 }}>
              <PrintLabelButton
                target={{
                  entityType: "Cryovial",
                  entityId: s.cryovialId,
                  code: s.code,
                  displayName: s.organismName || s.code
                }}
              />
            </div>
          </div>
        </div>

        <PrintTypography>
        <div className="two-col-grid">
          <div className="section-card">
            <div className="section-label">batch identity</div>
            <div className="data-grid">
              <span className="key">Code</span><span className="value mono">{s.code}</span>
              <span className="key">Organism</span><span className="value">{s.organismName}</span>
              {strainLine(s) && (<><span className="key">Reference strain</span><span className="value mono">{strainLine(s)}</span></>)}
              <span className="key">Source material</span><span className="value">{s.materialName}</span>
              <span className="key">Material batch</span><span className="value mono">{s.materialBatchNumber || "—"}</span>
              <span className="key">Manufacturer</span><span className="value">{s.manufacturerName || "—"}</span>
              <span className="key">Expires</span><span className="value">{d(s.expiryDate)}</span>
            </div>
          </div>
          <div className="section-card">
            <div className="section-label">stock &amp; approval</div>
            <div className="data-grid">
              <span className="key">Vials prepared</span><span className="value mono">{s.numberOfVialsPrepared}</span>
              <span className="key">Vials remaining</span>
              <span className="value mono">{s.vialsRemaining}{depleted ? " (depleted)" : ""}</span>
              <span className="key">Storage</span><span className="value">{s.storageCondition || "—"}</span>
              <span className="key">Approval</span><span className="value">{humanize(s.approvalStatus)}</span>
              <span className="key">Prepared by</span><span className="value">{s.preparedByName}</span>
              {s.approvedByName && (<><span className="key">Decided by</span><span className="value">{s.approvedByName}</span></>)}
              {s.approvedAt && (<><span className="key">Decided at</span><span className="value mono">{dt(s.approvedAt)}</span></>)}
            </div>
          </div>
        </div>

        <div className="section-card">
          <div className="section-label">physical check</div>
          <div style={{ fontSize: 14, fontWeight: 500 }}>
            {s.physicalCheckConfirmed
              ? "Confirmed against organism reference description"
              : (s.physicalCheckText || "No physical check recorded")}
          </div>
          {s.physicalCheckConfirmed && s.physicalCheckText && (
            <div style={{ fontSize: 13, color: "var(--color-text-tertiary)", marginTop: 4 }}>
              Notes: {s.physicalCheckText}
            </div>
          )}
        </div>

        <div style={{ marginBottom: 24 }}>
          <div className="section-divider">
            <div className="section-label">identity confirmation panel</div>
            <div className="line" />
          </div>
          <div className="test-card">
            <div className="test-header">
              <div className="test-header-left">
                <div className={`test-icon ${s.identityConfirmations.length === 0 ? "is-neutral" : ""}`}>
                  {s.identityConfirmations.length === 0 ? <DotIcon /> : <CheckIcon />}
                </div>
                <div>
                  <div className="test-title">Identity confirmation</div>
                  <div className="test-subtitle">
                    {s.identityConfirmations.length} media {s.identityConfirmations.length === 1 ? "row" : "rows"} · this is the only place batch identity is confirmed
                  </div>
                </div>
              </div>
            </div>
            <div className="observation-row">
              {s.identityConfirmations.length === 0 ? (
                <span style={{ fontSize: 13, color: "var(--color-text-quaternary)" }}>No panel rows recorded.</span>
              ) : (
                s.identityConfirmations.map((i, idx) => (
                  <div className="observation-item" key={idx}>
                    <span className="obs-step">
                      {i.mediaLotNumber ?? "—"}
                      <span className="obs-meta">{i.incubatorName ? ` · ${i.incubatorName}` : ""}</span>
                    </span>
                    <span>
                      <strong>{i.observationText || "—"}</strong>
                      <span className="obs-meta"> · {d(i.incubationStart)} → {d(i.incubationEnd)}</span>
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {s.unthawedVialsDestruction && (
          <div style={{ marginBottom: 24 }}>
            <div className="section-divider">
              <div className="section-label">unthawed vials destroyed</div>
              <div className="line" />
            </div>
            <div className="observation-item">
              <span className="obs-step">Biological waste destruction</span>
              <span>{s.unthawedVialsDestruction}</span>
            </div>
          </div>
        )}

        {s.thawHistory.length > 0 && (
          <div style={{ marginBottom: 24 }}>
            <div className="section-divider">
              <div className="section-label">thaw history</div>
              <div className="line" />
            </div>
            <div className="timeline-wrap">
              {s.thawHistory.map((t, i) => (
                <div className="observation-item" key={i}>
                  <span className="obs-step">Vial thawed</span>
                  <span>
                    <strong>{t.thawedByName}</strong>
                    <span className="obs-meta"> · {dt(t.thawedAt)}</span>
                    {t.notes && <span className="obs-meta"> · {t.notes}</span>}
                    {t.usedInMediaLots.length > 0 && (
                      <span className="obs-meta"> · Used in: {t.usedInMediaLots.join(", ")}</span>
                    )}
                    <span className="obs-meta"> · Destroyed: {t.destruction ?? "not yet"}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* The destruction and its reason are read here; the printed record keeps its content. */}
        <EventTimelineSection events={s.timeline.map((e) => ({ ...e, screenOnly: e.eventType === "BatchDestroyed" }))} />
        <SignatureSection signatures={s.signatures} />
        <ArchivedCopiesSection
          copies={archivedCopies}
          error={archivedCopiesError}
          onDownload={(archiveId, fileName) => ArchivedRecordsService.download(archiveId, fileName)}
        />
        <ReportFooter documentId={s.code} />
        </PrintTypography>
      </div>

      <PrintButton />
    </div>
    </PinnedLightTheme>
  );
}
