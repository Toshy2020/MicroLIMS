import { printTokens } from "../../theme/printTokens";
import { useState, useEffect, useRef } from "react";
import { withLot } from "../testPreparation/preparationMaterial";
import { useParams } from "react-router-dom";
import { SampleSummaryService } from "./services/SampleSummaryService";
import { SampleStabilityChip } from "../stability/SampleStabilityChip";
import { ArchivedRecordsService, ArchivedRecordSummary } from "./services/ArchivedRecordsService";
import { ArchivedCopiesSection } from "./reportPrimitives";
import { SummaryMatrix } from "./SummaryMatrix";
import { TestResultCard } from "./TestResultCards";
import { SampleSummary } from "./types/sampleSummaryTypes";
import { reportStyles } from "./reportStyles";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { PrintTypography } from "../../theme/PrintTypography";
import { formatDateTimeWithTimeZone, formatLabCalendarDate, formatUtcDateTime } from "../../utils/formatDate";
import { evidencePhotoService, type EvidencePhotoItem } from "../../services/evidencePhotoService";
import { Ltr } from "../../components/Ltr";
import { PhotoViewer } from "../../components/photos/PhotoViewer";
import { useTranslation } from "../../i18n";

export const CheckIcon = ({ strokeWidth = 2.5 }: { strokeWidth?: number }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);
export const CrossIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);
export const DotIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="4" />
  </svg>
);

// Enum names reach the client in PascalCase ("FinishedProduct",
// "WithinLimits"). On a controlled document they need to read as English.
// Consecutive capitals are preserved so acronyms survive: "TAMC" stays
// "TAMC", "OOSInvestigation" becomes "OOS investigation".
export const humanize = (v: string | null | undefined): string => {
  if (!v) return "—";
  return v
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\s+(.)/g, (_, c: string) => " " + c.toLowerCase());
};

export const dt = (v: string | null | undefined) =>
  v ? formatDateTimeWithTimeZone(v) : "—";
export const d = (v: string | null | undefined) =>
  v ? formatLabCalendarDate(v) : "—";
const hhmm = (v: string | null | undefined) =>
  v ? formatDateTimeWithTimeZone(v) : "";

// Terminal states render red; anything mid-flight renders neutral.
function statusTone(status: string): "" | "is-danger" | "is-warning" | "is-neutral" {
  if (status === "Approved") return "";
  if (status === "Rejected") return "is-danger";
  if (status === "UnderReview" || status === "UnderApproval") return "is-warning";
  return "is-neutral";
}

// Same palette as StatusBadge.tsx's color map, for the location table's
// status chip - both the CFU/count severity ladder and the pathogen
// Detected/Absent call.
export const LOCATION_STATUS_COLOR: Record<string, string> = {
  WithinLimits: printTokens.positiveInk,
  LimitsNotConfigured: printTokens.alertInk,
  AlertLimitExceeded: printTokens.alertInk,
  ActionLimitExceeded: printTokens.actionInk,
  OutOfSpecification: printTokens.dangerInk,
  Detected: printTokens.dangerInk,
  Absent: printTokens.positiveInk
};

function isPartialSummary(s: SampleSummary): boolean {
  return (
    s.allSectionsVisible === false ||
    s.timeline.some((e) => e.detailsHidden) ||
    (s.hiddenSignatureCount ?? 0) > 0 ||
    (s.hiddenUnlinkedSignatureCount ?? 0) > 0
  );
}

// The sample-level lifecycle track. Per-TestOrder step history stays
// inside each test card - with several tests running in parallel there is
// no single step sequence to draw, so this shows only the states the
// Sample itself passes through. For a limited viewer, steps come strictly
// from visible events and visible sections (never from a hidden laboratory's
// event or empty flat fields).
function buildTimeline(s: SampleSummary) {
  const partial = isPartialSummary(s);
  const visibleEvents = s.timeline.filter((e) => !e.detailsHidden);
  const eventAt = (type: string) => visibleEvents.find((e) => e.eventType === type)?.timestamp ?? null;
  const firstIncubation = s.testOrders
    .flatMap((t) => t.incubations.map((i) => i.startedAt))
    .sort()[0] ?? null;

  const voided = s.status === "Voided";
  const hasVisibleScope = partial && s.sections && s.sections.length > 0;
  const visibleSections = hasVisibleScope ? (s.sections ?? []).filter((sec) => sec.canView) : [];
  const latest = (values: Array<string | null | undefined>) => {
    const sorted = values.filter((v): v is string => Boolean(v)).sort();
    return sorted.length > 0 ? sorted[sorted.length - 1] : null;
  };
  const decided = s.status === "Approved" || s.status === "Rejected";
  const anyVisibleRejected = visibleSections.some((sec) => sec.status === "Rejected");
  const allVisibleApproved = visibleSections.length > 0 && visibleSections.every((sec) => sec.status === "Approved");
  const allVisibleClosed = visibleSections.length > 0 && visibleSections.every((sec) => sec.status === "Closed");

  const steps: Array<{ label: string; at: string | null; danger?: boolean }> = [
    { label: "Received", at: s.receivedAt },
    { label: "In testing", at: firstIncubation },
    { label: "Under review", at: eventAt("SubmittedForReview") },
    { label: "Under approval", at: hasVisibleScope ? latest(visibleSections.map((sec) => sec.reviewedAt)) ?? s.reviewedAt : s.reviewedAt }
  ];

  // A void is not a decision about the material - it closes the record
  // under its own label, timed by the SampleVoided event.
  if (voided) {
    steps.push({ label: "Voided", at: eventAt("SampleVoided"), danger: true });
  } else if (hasVisibleScope) {
    if (anyVisibleRejected) {
      steps.push({ label: "Rejected", at: latest(visibleSections.map((sec) => sec.approvedAt)), danger: true });
    } else if (allVisibleApproved) {
      steps.push({ label: "Approved", at: latest(visibleSections.map((sec) => sec.approvedAt)), danger: false });
    } else if (allVisibleClosed) {
      steps.push({ label: "Closed", at: latest(visibleSections.map((sec) => sec.closedAt)), danger: false });
    }
  } else {
    steps.push({
      label: s.status === "Rejected" ? "Rejected" : "Approved",
      at: decided ? s.approvedAt ?? eventAt("ApprovalDecisionMade") : null,
      danger: s.status === "Rejected"
    });
  }
  return steps;
}

function AppendixPhotoImage({ photo, onReady, onFailure }: { photo: EvidencePhotoItem; onReady: () => void; onFailure: () => void }) {
  const { t } = useTranslation("common");
  const [failed, setFailed] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onFailureRef = useRef(onFailure);
  onFailureRef.current = onFailure;
  const activeRef = useRef(true);
  const decodeGenerationRef = useRef(0);

  const markFailed = () => {
    setFailed(true);
    onFailureRef.current();
  };

  useEffect(() => {
    activeRef.current = true;
    const controller = new AbortController();
    let createdUrl: string | null = null;
    evidencePhotoService
      .fetchDisplayBlob(photo.id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setSrc(createdUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
          onFailureRef.current();
        }
      });
    return () => {
      activeRef.current = false;
      decodeGenerationRef.current += 1;
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photo.id]);

  if (!src || failed) return null;
  return (
    <img
      src={src}
      onLoad={(e) => {
        const img = e.currentTarget;
        if (typeof img.decode === "function") {
          const generation = ++decodeGenerationRef.current;
          void img.decode().then(
            () => {
              if (!activeRef.current || decodeGenerationRef.current !== generation) return;
              onReadyRef.current();
            },
            () => {
              if (!activeRef.current || decodeGenerationRef.current !== generation) return;
              markFailed();
            }
          );
        } else {
          onReadyRef.current();
        }
      }}
      onError={markFailed}
      alt={photo.caption || t("photos.appendixImageAlt", { id: photo.id })}
      style={{ maxWidth: "100%", maxHeight: 360, objectFit: "contain", borderRadius: 6, border: "1px solid var(--color-border)" }}
    />
  );
}

export function SampleReportPage() {
  const { id } = useParams();
  return <SampleReport key={id} id={id} />;
}

function SampleReport({ id }: { id: string | undefined }) {
  const { t } = useTranslation(["testingWorkspace", "common"]);
  const listSeparator = t("listSeparator", { ns: "common", defaultValue: ", " });
  const [summary, setSummary] = useState<SampleSummary | null>(null);
  const [photoListStatus, setPhotoListStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [listAttempt, setListAttempt] = useState(0);
  const [imageAttempt, setImageAttempt] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const [readyImages, setReadyImages] = useState<ReadonlySet<number>>(new Set());
  const [samplePhotos, setSamplePhotos] = useState<EvidencePhotoItem[]>([]);
  const [includePhotos, setIncludePhotos] = useState(false);
  const [viewingPhoto, setViewingPhoto] = useState<EvidencePhotoItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [archivedCopies, setArchivedCopies] = useState<ArchivedRecordSummary[]>([]);
  const [archivedCopiesError, setArchivedCopiesError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setSummary(null);
    setError(null);
    SampleSummaryService.getSummary(Number(id), { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setSummary(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e?.response?.data?.message ?? "Failed to load the sample report.");
      });
    ArchivedRecordsService.getForEntity("Sample", Number(id))
      .then(setArchivedCopies)
      .catch(() => setArchivedCopiesError("The archived copies of this record could not be loaded. Reload the page to try again."));
    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    evidencePhotoService.listForSample(Number(id), controller.signal).then((list) => {
      if (controller.signal.aborted) return;
      setSamplePhotos(list);
      setPhotoListStatus("ready");
    }).catch(() => {
      if (!controller.signal.aborted) setPhotoListStatus("failed");
    });
    return () => controller.abort();
  }, [id, listAttempt]);

  const activePhotos = samplePhotos.filter((p) => !p.voidedAtUtc);
  const photosReady = photoListStatus === "ready" && !imageFailed && activePhotos.every((p) => readyImages.has(p.id));

  useEffect(() => {
    if (summary) document.title = `Sample Summary - ${summary.referenceNumber}`;
  }, [summary]);

  if (error) return <PinnedLightTheme><div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: printTokens.dangerInk }}>{error}</div></PinnedLightTheme>;
  if (!summary) return <PinnedLightTheme><div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: printTokens.tertiaryInk }}>Loading report…</div></PinnedLightTheme>;

  const s = summary;
  const steps = buildTimeline(s);
  const partial = isPartialSummary(s);
  const hiddenLabs = (s.sections ?? []).filter((sec) => !sec.canView).map((sec) => sec.sectionName).filter(Boolean);
  const hiddenTimelineEntries = s.timeline.filter((e) => e.detailsHidden);
  const hiddenSignatureCount = s.hiddenSignatureCount ?? 0;
  const hiddenUnlinkedSignatureCount = s.hiddenUnlinkedSignatureCount ?? 0;
  const hiddenSignatureSections = s.hiddenSignatureSections ?? [];
  const generatedAt = dt(new Date().toISOString());

  return (
    <>
    <PinnedLightTheme>
    <div className="report-root">
      <style>{reportStyles}</style>

      <PrintTypography>
      <div className="report-wrapper">
        <div className="report-header">
          <div className="report-header-left">
            <div className="label">sample summary report</div>
            <div className="sample-id">{s.referenceNumber}</div>
            <SampleStabilityChip stability={s.stability} />
            <div className="subtitle">
              {humanize(s.category)}
              {s.displayName ? <> · <strong>{s.displayName}</strong></> : ""}
              {s.batchNumber ? ` · Batch: ${s.batchNumber}` : ""}
            </div>
          </div>
          <div className="report-header-right">
            <div className={`status-badge ${statusTone(s.status)}`}>
              {s.status === "Rejected" ? <CrossIcon /> : s.status === "Approved" ? <CheckIcon /> : <DotIcon />}
              {s.statusDisplay}
            </div>
            <div className="header-date">Received {dt(s.receivedAt)}</div>
          </div>
        </div>

        {partial && (
          <div className="section-card" role="note" style={{ marginBottom: 16 }}>
            <div className="section-label">{t("sampleSummary.dialog.partialView")}</div>
            <div style={{ fontSize: 13 }}>
              {hiddenLabs.length > 0
                ? t("sampleSummary.dialog.partialReportNoticeWithSections", { sections: hiddenLabs.join(listSeparator) })
                : t("sampleSummary.dialog.partialReportNotice")}
            </div>
          </div>
        )}

        <div className="two-col-grid">
          <div className="section-card">
            <div className="section-label">sample identity</div>
            <div className="data-grid">
              <span className="key">Reference</span><span className="value mono">{s.referenceNumber}</span>
              <span className="key">Category</span><span className="value">{humanize(s.category)}</span>
              <span className="key">Item</span><span className="value">{s.displayName || "—"}</span>
              {s.category === "AfterCleaning" && (
                <>
                  <span className="key">Prev. Product</span><span className="value">{s.previousProductName ?? "—"}</span>
                  <span className="key">Prev. Batch</span><span className="value mono">{s.previousProductBatchNumber ?? s.batchNumber ?? "—"}</span>
                </>
              )}
              {s.productionStage && (<><span className="key">Stage</span><span className="value">{s.productionStage}</span></>)}
              {s.category !== "AfterCleaning" && (<><span className="key">Batch</span><span className="value mono">{s.batchNumber ?? "—"}</span></>)}
              <span className="key">Control</span><span className="value mono">{s.controlNumber}</span>
              <span className="key">Cause</span><span className="value">{s.causeOfTesting}</span>
              <span className="key">Quantity</span><span className="value">{s.sampleQuantity ?? "—"}</span>
              {s.waterSamplingPointCode && (
                <><span className="key">Sampling point</span>
                <span className="value">{s.waterSamplingPointCode}, {s.waterSamplingPointLocation}</span></>
              )}
              {s.storageCondition && (
                <><span className="key">Storage</span>
                <span className="value">{s.storageCondition === "Refrigerator" ? `Refrigerator (${s.storageTimeHours ?? "?"}h)` : s.storageCondition}</span></>
              )}
            </div>
          </div>
          <div className="section-card">
            <div className="section-label">dates &amp; personnel</div>
            <div className="data-grid">
              <span className="key">Manufactured</span><span className="value">{d(s.mfgDate)}</span>
              <span className="key">Expires</span><span className="value">{d(s.expDate)}</span>
              <span className="key">Received by</span><span className="value">{s.receivedByName}</span>
              <span className="key">Received at</span><span className="value mono">{dt(s.receivedAt)}</span>
              <span className="key">Sampled by</span><span className="value">{s.sampledBy}</span>
              {s.reviewedByName && (<><span className="key">Reviewed by</span><span className="value">{s.reviewedByName}</span></>)}
              {s.approvedByName && (<><span className="key">Approved by</span><span className="value">{s.approvedByName}</span></>)}
            </div>
          </div>
        </div>

        {s.preparation && (
          <div className="section-card">
            <div className="section-label">sample preparation</div>
            <div className="prep-grid">
              <div className="prep-item">
                <div className="prep-label">Amount</div>
                <div className="prep-value">{s.preparation.amount}</div>
              </div>
              <div className="prep-item">
                <div className="prep-label">Technique</div>
                <div className="prep-value">{humanize(s.preparation.technique)}</div>
                {s.preparation.technique === "Filtration" && (
                  <div className="prep-sub">Filtration {s.preparation.filtrationVolume ?? "—"} · Washing {s.preparation.washingVolume ?? "—"}</div>
                )}
              </div>
              <div className="prep-item">
                <div className="prep-label">Diluent</div>
                <div className="prep-value">{withLot(s.preparation.diluent || "—", s.preparation.diluentLotCode)}</div>
              </div>
              <div className="prep-item">
                <div className="prep-label">Neutralizer</div>
                <div className="prep-value">{withLot(s.preparation.neutralizer || "—", s.preparation.neutralizerLotCode)}</div>
              </div>
              <div className="prep-item">
                <div className="prep-label">Prepared by</div>
                <div className="prep-value">{s.preparation.preparedByName}</div>
                <div className="prep-sub">{dt(s.preparation.preparedAt)}</div>
              </div>
            </div>
          </div>
        )}

        <SummaryMatrix testOrders={s.testOrders} />

        <div style={{ marginBottom: 24 }}>
          <div className="section-divider">
            <div className="section-label">test results</div>
            <div className="line" />
          </div>
          {s.testOrders.map((t) => <TestResultCard key={t.testOrderId} test={t}
            showSop={s.itemId != null} labTimeZoneId={s.labTimeZoneId} sopCaptureStartDateUtc={s.sopCaptureStartDateUtc}
            photos={includePhotos ? samplePhotos : undefined} onViewPhoto={setViewingPhoto} />)}
          {s.testOrders.length === 0 && (
            <div className="section-card"><span style={{ fontSize: 13, color: printTokens.mutedInk }}>No tests recorded.</span></div>
          )}
        </div>

        <div style={{ marginBottom: 24 }}>
          <div className="section-divider">
            <div className="section-label">workflow timeline</div>
            <div className="line" />
          </div>
          <div className="timeline-wrap">
            <div className="timeline-track">
              {steps.map((step, i) => (
                <div key={step.label} style={{ display: "contents" }}>
                  {i > 0 && <div className={`timeline-connector ${step.at ? "" : "is-pending"}`} />}
                  <div className="timeline-step">
                    <div className={`step-dot ${step.at ? (step.danger ? "is-danger" : "") : "is-pending"}`}>
                      {step.at ? (step.danger ? <CrossIcon /> : <CheckIcon strokeWidth={3} />) : <DotIcon />}
                    </div>
                    <div className={`step-label ${step.at ? "" : "is-pending"}`}>{step.label}</div>
                    <div className="step-time">{hhmm(step.at)}</div>
                  </div>
                </div>
              ))}
            </div>
            {hiddenTimelineEntries.length > 0 && (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px dashed var(--color-border)", fontSize: 12 }}>
                {hiddenTimelineEntries.map((ev, idx) => (
                  <div key={`${ev.eventType}-${ev.timestamp}-${idx}`} style={{ marginBottom: 4 }}>
                    <strong>{humanize(ev.eventType)}{ev.sectionName ? ` (${ev.sectionName})` : ""}</strong>
                    {" — "}
                    {ev.sectionName
                      ? t("sampleSummary.dialog.detailsHidden")
                      : t("sampleSummary.dialog.detailsHiddenNoSection")}
                    {" · "}
                    <span className="mono">{dt(ev.timestamp)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {(s.signatures.length > 0 || hiddenSignatureCount > 0 || hiddenUnlinkedSignatureCount > 0) && (
          <div style={{ marginBottom: 24 }}>
            <div className="section-divider">
              <div className="section-label">electronic signatures</div>
              <div className="line" />
            </div>
            {s.signatures.length > 0 && (
              <div className="signature-grid">
                {s.signatures.map((sig, i) => (
                  <div className="signature-card" key={i}>
                    <div className="sig-header">
                      <div className="sig-icon"><CheckIcon /></div>
                      <div>
                        <div className="sig-name">{sig.printedName}</div>
                        {/* Full names collide across accounts in this lab, so the
                            username is what actually proves reviewer and approver
                            were different people. */}
                        <div className="sig-username">@{sig.username}</div>
                        <div className="sig-role">{humanize(sig.role)}</div>
                      </div>
                    </div>
                    <div className="sig-time">{formatUtcDateTime(sig.signedAt)}</div>
                    {/* 11.50(b): the meaning attested to, worded on the server so this
                        page and the exported PDF state the same thing. */}
                    <div className="sig-meaning">Meaning: {sig.meaningText}</div>
                    {sig.comment && <div className="sig-comment">“{sig.comment}”</div>}
                  </div>
                ))}
              </div>
            )}
            {hiddenSignatureCount > 0 && (
              <div style={{ marginTop: 8, fontSize: 12 }}>
                {hiddenSignatureSections.length > 0
                  ? t("sampleSummary.approval.signaturesHiddenWithSections", {
                      count: hiddenSignatureCount,
                      sections: hiddenSignatureSections.join(listSeparator)
                    })
                  : t("sampleSummary.approval.signaturesHidden", { count: hiddenSignatureCount })}
              </div>
            )}
            {hiddenUnlinkedSignatureCount > 0 && (
              <div style={{ marginTop: 4, fontSize: 12 }}>
                {t("sampleSummary.approval.signaturesHiddenUnlinked", { count: hiddenUnlinkedSignatureCount })}
              </div>
            )}
          </div>
        )}

        <ArchivedCopiesSection
          copies={archivedCopies}
          error={archivedCopiesError}
          onDownload={(archiveId, fileName) => ArchivedRecordsService.download(archiveId, fileName)}
        />

        {includePhotos && photoListStatus === "ready" && (
          <div className="section-card" data-testid="report-photos-appendix">
            <div className="section-label">{t("photos.appendixHeading", { ns: "common" })}</div>
            {activePhotos.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--color-text-tertiary)" }}>{t("photos.noRecordedPhotos", { ns: "common" })}</div>
            ) : (
              <div style={{ display: "grid", gap: 16 }}>
                {activePhotos
                  .map((p) => {
                    const order = s.testOrders.find((o) => o.testOrderId === p.testOrderId);
                    return (
                      <div key={p.id} style={{ borderBottom: "1px dashed var(--color-border)", paddingBottom: 12 }}>
                        <AppendixPhotoImage
                          key={imageAttempt}
                          photo={p}
                          onReady={() => setReadyImages((previous) => new Set([...previous, p.id]))}
                          onFailure={() => setImageFailed(true)}
                        />
                        <div style={{ fontSize: 12, color: "var(--color-text-secondary)", marginTop: 6 }}>
                          {order ? `${order.testCode} — ${order.testDisplayName}` : ""}
                          {p.stepName ? ` · ${p.stepName}` : ""}
                          {p.caption ? ` · ${p.caption}` : ""}
                          {" · "}
                          {p.uploadedByName} · <Ltr>{formatDateTimeWithTimeZone(p.uploadedAtUtc, { timeZone: s.labTimeZoneId ?? "UTC" })}</Ltr>
                          {p.addedLater && p.addedLaterReason ? ` · ${t("photos.addedLaterBadge", { ns: "common" })}: ${p.addedLaterReason}` : ""}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        <div className="report-footer">
          <div><strong>This is a controlled document generated by MicroLIMS. Any printed copy is uncontrolled.</strong></div>
          <div>Document ID: {s.referenceNumber} · Generated: {generatedAt}</div>
        </div>
      </div>
      </PrintTypography>

      <div
        className="no-print"
        style={{
          position: "fixed",
          bottom: 24,
          right: 24,
          display: "flex",
          alignItems: "center",
          gap: 12,
          background: printTokens.white,
          padding: "8px 12px",
          borderRadius: 10,
          boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
          border: `1px solid ${printTokens.border}`
        }}
      >
        {includePhotos && (photoListStatus === "failed" || imageFailed) && (
          <div role="alert">
            {t(photoListStatus === "failed" ? "photos.loadListFailed" : "photos.appendixImageLoadFailed", { ns: "common" })}
            <button type="button" onClick={() => {
              if (photoListStatus === "failed") {
                setPhotoListStatus("loading");
                setListAttempt((attempt) => attempt + 1);
              }
              setImageFailed(false);
              setReadyImages(new Set());
              setImageAttempt((attempt) => attempt + 1);
            }}>{t("actions.retry", { ns: "common" })}</button>
          </div>
        )}
        {includePhotos && !photosReady && photoListStatus !== "failed" && !imageFailed && (
          <span role="status">{t("photos.loadingAppendix", { ns: "common" })}</span>
        )}
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={includePhotos}
            onChange={(e) => {
              setReadyImages(new Set());
              setImageFailed(false);
              setIncludePhotos(e.target.checked);
            }}
          />
          {t("photos.includePhotosInPdf", { ns: "common" })}
        </label>
        <button className="print-btn" style={{ position: "static" }} disabled={includePhotos && !photosReady} onClick={() => window.print()}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <polyline points="6 9 6 2 18 2 18 9" />
            <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
            <rect x="6" y="14" width="12" height="8" />
          </svg>
          Print / Save PDF
        </button>
      </div>
    </div>
    </PinnedLightTheme>
    <PhotoViewer open={viewingPhoto !== null} photo={viewingPhoto} onClose={() => setViewingPhoto(null)} timeZone={s.labTimeZoneId} />
    </>
  );
}

