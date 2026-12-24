import { printTokens } from "../../theme/printTokens";
import { Fragment, useEffect, useState, type JSX } from "react";
import { useParams } from "react-router-dom";
import { Box, ToggleButtonGroup, ToggleButton, Alert, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../i18n";
import { SampleSummaryService } from "./services/SampleSummaryService";
import {
  filterTestOrdersBySection,
  groupTestOrdersBySection,
  sectionScope,
  CoaMatrix,
  CoaSimpleResult,
  CoaSimpleRow,
  CoaColumn
} from "./coaAggregation";
import {
  SampleSummary,
  SignatureTrailItem,
  TestOrderSummaryDetail,
  SampleSectionSummaryDetail
} from "./types/sampleSummaryTypes";
import { SopMethodLine, SopRevisionNotice } from "./components/SopMethodDetails";
import { reportStyles } from "./reportStyles";
import { SampleStabilityChip } from "../stability/SampleStabilityChip";
import { dt, d, humanize } from "./SampleReportPage";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { PrintTypography } from "../../theme/PrintTypography";
import { OosBanner } from "../oosTracking/components/OosBanner";
import {
  oosInvestigationService,
  type OosInvestigationListItemDto
} from "../../services/oosInvestigationService";

// Certificate-only print overrides, deliberately kept out of reportStyles:
// that stylesheet is shared with the media and cryovial reports, and this
// route is the only one that should lose its @page margins.
//
// A certificate is a controlled document, so the browser's own header and
// footer do not belong on it - they stamp the print time, the tab title, the
// page number and the full URL over a record that already carries its own
// "Generated" line and Document ID. Chromium only omits them at margin: 0.
//
// A named @page was tried first and was wrong: changing the page name on an
// element forces a page break before it, so the certificate opened with a
// blank sheet. Because this component mounts alone on its route and injects
// its own styles, overriding the default @page here reaches nothing else.
//
// The margins come back as padding. That applies once rather than per page,
// so a certificate long enough to break onto a second page would start it at
// the paper edge; certificates are a single page today. The reader can also
// re-enable headers from the print dialog - this sets the default, it cannot
// override the browser.
const coaPrintStyles = `
@media print {
  @page { size: A4 portrait; margin: 0; }
  .coa-page { padding: 18mm 16mm 22mm 16mm !important; }
  .no-print { display: none !important; }
}
`;

// A lab's section status while it's still in the testing/review/approval
// pipeline - the "not final yet" set the CoA-unavailable screen reports
// on. Approved/Rejected/RetestRequested/Closed/Voided are all final: the
// lab is done deciding, even though only Approved/Closed-as-rejected
// grants a certificate.
const OPEN_SECTION_STATUSES = new Set(["InTesting", "UnderReview", "UnderApproval"]);

function computeCombinedCertificateDate(s: SampleSummary): string | null {
  let latest: string | null = null;
  let maxMs = -Infinity;
  for (const sec of s.sections ?? []) {
    for (const ts of [sec.approvedAt, sec.closedAt]) {
      if (ts) {
        const ms = new Date(ts).getTime();
        if (!Number.isNaN(ms) && ms > maxMs) {
          maxMs = ms;
          latest = ts;
        }
      }
    }
  }
  return latest ?? s.approvedAt;
}

// Every qualitative (pathogen) test on a Water sample shares the same
// absence requirement - no per-test variation exists anywhere in the
// schema (see coaAggregation.ts). Repeating "Spec: Absent / 10 mL" under
// every qualitative test's own column is pure duplication, so adjacent
// qualitative columns share one spanning header cell instead.
const QUALITATIVE_SPEC_LABEL = "Absent / 10 mL";

// Second header row: quantitative tests keep their own four sub-columns;
// consecutive qualitative tests collapse into a single spanning cell so
// the shared spec text isn't repeated once per organism.
function renderSubHeaderRow(columns: CoaColumn[]) {
  const cells: JSX.Element[] = [];
  let i = 0;
  while (i < columns.length) {
    const c = columns[i];
    if (c.isQuantitative) {
      cells.push(
        <Fragment key={c.testOrderId}>
          <th className="sub">Alert</th>
          <th className="sub">Action</th>
          <th className="sub">Spec</th>
          <th className="sub">
            Result
            {c.unit && <div className="coa-unit-sub">{c.unit}</div>}
          </th>
        </Fragment>
      );
      i++;
      continue;
    }
    const groupStart = i;
    while (i < columns.length && !columns[i].isQuantitative) i++;
    cells.push(
      <th key={`qual-${columns[groupStart].testOrderId}`} className="sub spec-req" colSpan={i - groupStart}>
        Spec: {QUALITATIVE_SPEC_LABEL}
      </th>
    );
  }
  return cells;
}

// The decisions the certificate carries (CoA manual: review, approval, rejection, testing closure; a
// retest or new-sample request is the section's recorded decision). Every recorded signature of these
// meanings prints, in the server's signing order. Other meanings on the trail (for example
// Responsibility) are not certificate decisions and stay on the sample report.
const REVIEW_MEANING = "Reviewed";
const DECISION_MEANINGS = new Set(["Approved", "Rejected", "TestingClosed", "RetestRequested", "NewSampleRequested"]);

function certificateSignatures(signatures: SignatureTrailItem[]): SignatureTrailItem[] {
  return signatures.filter((sig) => sig.meaning === REVIEW_MEANING || DECISION_MEANINGS.has(sig.meaning));
}

// Signature time as recorded: UTC with the zone shown, whatever the viewer's zone.
const signedAtUtc = (value: string) => formatDateTimeWithTimeZone(value, { timeZone: "UTC" });

// One recorded signature, exactly as stored on the server: snapshot printed name, username, role, the
// server's own meaning sentence and the UTC instant. Nothing here is composed by the client.
function RecordedSignatureBlock({ sig, context, closeReason }: { sig: SignatureTrailItem; context?: string; closeReason?: string | null }) {
  return (
    <div className="coa-sig-block">
      <div className="sn">{sig.printedName}</div>
      <div className="sr">{[`@${sig.username}`, humanize(sig.role), context].filter(Boolean).join(" · ")}</div>
      <div className="sm">"{sig.meaningText}"</div>
      {sig.meaning === "TestingClosed" && closeReason ? <div className="sm">Reason: {closeReason}</div> : null}
      <div className="st">{signedAtUtc(sig.signedAt)}</div>
    </div>
  );
}

// A step the record says happened but whose signature row is missing is "Signature record unavailable"
// (older record); "Not signed" is only for a step known to be unsigned. Neither invents a name or time.
function MissingSignatureBlock({ role, state }: { role: string; state: "unavailable" | "notSigned" }) {
  return (
    <div className="coa-sig-block">
      <div className="sn">{state === "unavailable" ? "Signature record unavailable" : "Not signed"}</div>
      <div className="sr">{role}</div>
    </div>
  );
}

// Whole-sample certificate (one laboratory): the sample's own trail is this laboratory's trail.
function SampleSignatureBlocks({ summary, isPropagatedOutcome }: { summary: SampleSummary; isPropagatedOutcome: boolean }) {
  const recorded = certificateSignatures(summary.signatures);
  const hasReview = recorded.some((sig) => sig.meaning === REVIEW_MEANING);
  const hasDecision = recorded.some((sig) => DECISION_MEANINGS.has(sig.meaning));
  const reviewHappened = Boolean(summary.reviewedAt || summary.reviewedByName);
  // A rejection never sets approvedAt/approvedByName, so the decision is also read from the decision
  // itself and from the single section row (approved or closed time).
  const onlySection = summary.sections?.length === 1 ? summary.sections[0] : undefined;
  const decisionHappened = Boolean(
    summary.approvedAt || summary.approvedByName || summary.approvalDecision != null
    || onlySection?.approvedAt || onlySection?.closedAt || onlySection?.approvalDecision != null
  );
  return (
    <>
      {!hasReview && <MissingSignatureBlock role="Reviewer" state={reviewHappened ? "unavailable" : "notSigned"} />}
      {recorded.map((sig, index) => <RecordedSignatureBlock key={`${sig.meaning}-${sig.username}-${sig.signedAt}-${index}`} sig={sig} />)}
      {!hasDecision && !isPropagatedOutcome && (
        <MissingSignatureBlock role="Approver" state={decisionHappened ? "unavailable" : "notSigned"} />
      )}
    </>
  );
}

// One laboratory's certificate blocks, from the signatures the server bound to that laboratory.
function SectionSignatureBlocks({ sec, withContext, isPropagatedOutcome = false }: { sec: SampleSectionSummaryDetail; withContext: boolean; isPropagatedOutcome?: boolean }) {
  const recorded = certificateSignatures(sec.signatures);
  const context = withContext ? sec.sectionName : undefined;
  const hasReview = recorded.some((sig) => sig.meaning === REVIEW_MEANING);
  const hasDecision = recorded.some((sig) => DECISION_MEANINGS.has(sig.meaning));
  const reviewHappened = Boolean(sec.reviewedAt || sec.reviewedByName);
  const decisionHappened = Boolean(sec.approvedAt || sec.approvedByName || sec.closedAt || sec.closedByName);
  const propagated = isPropagatedOutcome
    || sec.approvalDecision === "RetestRetainedSample" || sec.approvalDecision === "NewSampleRequest";
  const roleLabel = (role: string) => (withContext ? `${role}: ${sec.sectionName}` : role);
  return (
    <>
      {!hasReview && reviewHappened && <MissingSignatureBlock role={roleLabel("Reviewer")} state="unavailable" />}
      {recorded.map((sig, index) => (
        <RecordedSignatureBlock key={`${sec.sectionId}-${sig.meaning}-${sig.username}-${sig.signedAt}-${index}`}
          sig={sig} context={context} closeReason={sec.closeReason} />
      ))}
      {!hasDecision && !propagated && sec.status === "Voided" && (
        <div className="coa-sig-block">
          <div className="sn">{humanize(sec.status)}</div>
          <div className="sr">{sec.sectionName}</div>
        </div>
      )}
      {!hasDecision && !propagated && sec.status !== "Voided" && (
        <MissingSignatureBlock role={roleLabel("Approver")} state={decisionHappened ? "unavailable" : "notSigned"} />
      )}
    </>
  );
}

function CoaMatrixTable({ matrix }: { matrix: CoaMatrix }) {
  return (
    <>
      <div style={{ overflowX: "auto" }}>
        <table className="coa-matrix">
          <thead>
            <tr>
              <th className="loc-col" rowSpan={2}>Location</th>
              {matrix.columns.map((c) => (
                <th key={c.testOrderId} className="grp" colSpan={c.isQuantitative ? 4 : 1}>
                  {c.testDisplayName || c.testCode}
                </th>
              ))}
            </tr>
            <tr>{renderSubHeaderRow(matrix.columns)}</tr>
          </thead>
          <tbody>
            {matrix.rows.map((r) => (
              <tr key={r.locationKey}>
                <td className="loc-col">{r.locationName}</td>
                {r.cells.map((cell, i) => {
                  const col = matrix.columns[i];
                  if (!cell) {
                    return col.isQuantitative ? (
                      <Fragment key={col.testOrderId}>
                        <td>—</td>
                        <td>—</td>
                        <td>—</td>
                        <td>—</td>
                      </Fragment>
                    ) : (
                      <td key={col.testOrderId}>—</td>
                    );
                  }
                  if (cell.kind === "quantitative") {
                    return (
                      <Fragment key={col.testOrderId}>
                        <td className="lim-dim">{cell.alert ?? "—"}</td>
                        <td className="lim-dim">{cell.action ?? "—"}</td>
                        <td className="lim-dim">{cell.spec ?? "—"}</td>
                        <td className={cell.conform ? "r-pass" : "r-fail"}>{cell.result}</td>
                      </Fragment>
                    );
                  }
                  return (
                    <td key={col.testOrderId} className={cell.conform ? "r-pass" : "r-fail"}>
                      {cell.result}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="coa-footnote">
        {matrix.units.length > 0 && (
          <>Alert / Action / Spec shown in {matrix.units.join(", ")}, configured per sampling location. </>
        )}
        "Spec: {QUALITATIVE_SPEC_LABEL}" indicates absence is required by method in a 10 mL sample; the Result column states the actual finding for that location.
      </div>
    </>
  );
}

function SupportingRowEls({ rows }: { rows: CoaSimpleRow[] }) {
  return (
    <>
      {rows.map((r, i) => (
        <tr key={`support-${i}`}>
          <td>{r.testDisplayName || r.testCode}</td>
          <td>—</td>
          <td style={{ color: "var(--coa-ink3)", fontStyle: "italic" }}>{r.result}</td>
          <td>—</td>
        </tr>
      ))}
    </>
  );
}

// Supporting records (not-applicable tests, supplier-stated attributes) on
// their own, for a lab with no tested rows or once per combined certificate.
function SupportingRowsTable({ rows }: { rows: CoaSimpleRow[] }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="coa-simple">
        <tbody>
          <SupportingRowEls rows={rows} />
        </tbody>
      </table>
    </div>
  );
}

function CoaSimpleTable({ simple, testOrders, supportingRows = [] }: { simple: CoaSimpleResult; testOrders: TestOrderSummaryDetail[]; supportingRows?: CoaSimpleRow[] }) {
  const { t } = useTranslation("testingWorkspace");
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="coa-simple">
        <thead>
          <tr>
            <th>Test</th>
            <th>Specification</th>
            <th>Sample Result</th>
            <th>Analyst</th>
          </tr>
        </thead>
        <tbody>
          {simple.rows.map((r) => {
            const sourceRef = testOrders.find((t) => t.testOrderId === r.testOrderId)?.sourceSampleReferenceNumber;
            return (
              <tr key={`${r.testOrderId}-${r.testCode}`}>
                <td>
                  {r.testDisplayName || r.testCode}
                  {r.reportableRetest ? (
                    <div style={{ fontSize: 10, color: "var(--coa-ink3)" }}>
                      {t("sopCapture.reportableRetestLine", {
                        referenceNumber: r.reportableRetest.referenceNumber,
                        retestNumber: r.reportableRetest.retestNumber,
                        planRevision: r.reportableRetest.planRevision,
                        meaningText: r.reportableRetest.meaningText,
                        signerFullName: r.reportableRetest.signerFullName,
                        signedAt: formatDateTimeWithTimeZone(r.reportableRetest.signedAtUtc)
                      })}
                    </div>
                  ) : sourceRef && (
                    <div style={{ fontSize: 10, color: "var(--coa-ink3)" }}>
                      via retest {sourceRef}
                    </div>
                  )}
                </td>
                <td>{r.specification ?? "—"}</td>
                <td className={r.conform ? "r-pass" : "r-fail"}>
                  {r.result}
                  {!!r.identifiedOrganisms?.length && (
                    <div>{t("identifiedOrganisms", { ns: "identification", names: r.identifiedOrganisms.join(", ") })}</div>
                  )}
                </td>
                <td>
                  {r.analystName ? (
                    <>
                      {r.analystName}
                      <br />
                      <span style={{ color: "var(--coa-ink3)", fontSize: 11 }}>
                        {dt(r.analystAt)}
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
          {/* Supporting records: not-applicable tests and supplier-stated
              attributes. Listed after the results; the server verdict
              ignores them. */}
          <SupportingRowEls rows={supportingRows} />
        </tbody>
      </table>
    </div>
  );
}

export function SampleCoaPage() {
  const { id } = useParams();
  const { t } = useTranslation("testingWorkspace");
  const [summary, setSummary] = useState<SampleSummary | null>(null);
  const [error, setError] = useState<{ message: string; isCoded: boolean } | null>(null);
  const [investigations, setInvestigations] = useState<OosInvestigationListItemDto[]>([]);
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const sampleId = Number(id);
    setError(null);
    SampleSummaryService.getSummary(sampleId, { forCertificate: true })
      .then((data) => {
        if (!controller.signal.aborted) setSummary(data);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        const data = (
          e as {
            response?: { data?: { message?: unknown; errorDetails?: unknown } };
          } | null
        )?.response?.data;
        const hasCodedDetail = Array.isArray(data?.errorDetails) && data.errorDetails.length > 0;
        const msg = typeof data?.message === "string" && data.message.trim() ? data.message : "";
        if (hasCodedDetail && msg) {
          setError({ message: msg, isCoded: true });
        } else {
          setError({ message: "", isCoded: false });
        }
      });
    oosInvestigationService
      .getForSample(sampleId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setInvestigations(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setInvestigations([]);
      });
    return () => controller.abort();
  }, [id]);

  const isMultiSection = Boolean(summary?.sections && summary.sections.length > 1);

  // Every requested lab final (design.md §5.5, D10) - a rejected sample
  // qualifies for a combined CoA once no lab is still open, not only an
  // all-Approved one. allSectionsVisible still gates this: the viewer
  // can't see a combined certificate that includes a section's data they
  // don't have access to.
  const isCombinedEligible = Boolean(
    isMultiSection &&
    summary?.allSectionsVisible &&
    summary?.combinedCoaAvailable
  );

  const eligibleSections: SampleSectionSummaryDetail[] = isMultiSection && summary?.sections
    ? summary.sections.filter((sec) => sec.canView && sec.coaAvailable)
    : [];

  const defaultVariant = isCombinedEligible
    ? "combined"
    : eligibleSections.length > 0
    ? String(eligibleSections[0].sectionId)
    : null;

  const activeVariant =
    selectedVariant &&
    (selectedVariant === "combined"
      ? isCombinedEligible
      : eligibleSections.some((sec) => String(sec.sectionId) === selectedVariant))
      ? selectedVariant
      : defaultVariant;

  const activeSection =
    isMultiSection && activeVariant && activeVariant !== "combined"
      ? eligibleSections.find((sec) => String(sec.sectionId) === activeVariant) ?? null
      : null;

  useEffect(() => {
    if (!summary) return;
    if (activeSection) {
      document.title = `Certificate of Analysis - ${activeSection.sectionName} - ${summary.referenceNumber}`;
    } else {
      document.title = `Certificate of Analysis - ${summary.referenceNumber}`;
    }
  }, [summary, activeSection]);

  if (error) {
    return (
      <PinnedLightTheme>
        <Box sx={{ maxWidth: 800, margin: "40px auto", px: 3 }}>
          <Stack spacing={1.5}>
            <Alert severity="error" role="alert">
              {error.isCoded ? error.message : t("coa.loadFailed")}
            </Alert>
            {investigations.length > 0 && <OosBanner investigations={investigations} />}
          </Stack>
        </Box>
      </PinnedLightTheme>
    );
  }

  if (!summary) {
    return (
      <PinnedLightTheme>
        <div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: printTokens.tertiaryInk }}>
          Loading certificate…
        </div>
      </PinnedLightTheme>
    );
  }

  const s = summary;
  // One notice per newer revision, naming the tests it applies to (D5 CONF-222: the certificate screen
  // carries the notice; repeating it per test order would print the same sentence over and over).
  const newerRevisionNotices: { newerSopRevision: NonNullable<(typeof s.testOrders)[number]["newerSopRevision"]>; testNames: string[] }[] = [];
  for (const order of s.testOrders) {
    if (order.isSuperseded || order.isOosInvalidated || !order.newerSopRevision) continue;
    if (activeSection && order.sectionId !== activeSection.sectionId) continue;
    const found = newerRevisionNotices.find(
      (n) =>
        n.newerSopRevision.revisionNumber === order.newerSopRevision?.revisionNumber &&
        n.newerSopRevision.effectiveDateUtc === order.newerSopRevision?.effectiveDateUtc
    );
    const name = order.testDisplayName || order.testCode;
    if (found) {
      if (!found.testNames.includes(name)) found.testNames.push(name);
    } else {
      newerRevisionNotices.push({ newerSopRevision: order.newerSopRevision, testNames: [name] });
    }
  }
  // Every verdict on this page - per result, per test and overall - comes
  // from the server (summary.certificate); the page only lays it out.
  const certificate = s.certificate.sample;
  const matrix = certificate.matrix;
  const simple = certificate.simple;

  if (!isMultiSection) {
    if (!s.combinedCoaAvailable) {
      return (
        <PinnedLightTheme>
          <div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: printTokens.tertiaryInk }}>
            A Certificate of Analysis is only available once this sample has been approved or rejected. Current status: {humanize(s.status)}.
          </div>
        </PinnedLightTheme>
      );
    }

    if (!matrix && !simple) {
      return (
        <PinnedLightTheme>
          <div style={{ padding: 32, fontFamily: "Segoe UI, sans-serif", color: printTokens.tertiaryInk }}>
            A Certificate of Analysis is not available for this sample - none of its tests have recorded results yet.
          </div>
        </PinnedLightTheme>
      );
    }
  }

  if (isMultiSection && !activeVariant) {
    // Labs still open account for why neither the combined certificate
    // (needs every lab final) nor any single-lab one (needs that lab
    // Approved) is ready yet - list those, not every non-Approved lab, so
    // an already-final Rejected/Closed lab doesn't read as "pending".
    const pendingSections = (s.sections ?? []).filter((sec) => OPEN_SECTION_STATUSES.has(sec.status));
    return (
      <PinnedLightTheme>
        <Box sx={{ maxWidth: 800, margin: "40px auto", px: 3 }}>
          <Alert severity="info">
            <Typography sx={{ fontWeight: 600, mb: 1 }}>
              Certificate of Analysis Not Available
            </Typography>
            <Typography variant="body2" sx={{ mb: pendingSections.length > 0 ? 1 : 0 }}>
              {pendingSections.length > 0
                ? "A Certificate of Analysis is not available yet. The following laboratories are not final yet:"
                : "No approved laboratory sections are currently accessible."}
            </Typography>
            {pendingSections.length > 0 && (
              <ul style={{ margin: "8px 0 0 0", paddingLeft: 20 }}>
                {pendingSections.map((sec) => (
                  <li key={sec.sectionId} style={{ fontSize: 13, marginTop: 4 }}>
                    <strong>{sec.sectionName}</strong>: {humanize(sec.status)}
                  </li>
                ))}
              </ul>
            )}
          </Alert>
        </Box>
      </PinnedLightTheme>
    );
  }

  const isPropagatedOutcome = s.approvalDecision === "RetestRetainedSample" || s.approvalDecision === "NewSampleRequest";
  const generatedAt = dt(new Date().toISOString());

  const coaTitle = activeSection
    ? `Certificate of Analysis - ${activeSection.sectionName}`
    : "Certificate of Analysis";

  return (
    <PinnedLightTheme>
      <div className="coa-root">
        <style>{reportStyles}</style>
        <style>{coaPrintStyles}</style>

        {isMultiSection && (
          <Box
            className="no-print"
            sx={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
              pt: 2.5,
              pb: 1
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 600, color: "var(--coa-ink2)" }}>
              Certificate Variant:
            </Typography>
            <ToggleButtonGroup
              value={activeVariant}
              exclusive
              size="small"
              onChange={(_, val) => {
                if (val) setSelectedVariant(val);
              }}
              aria-label="Certificate variant"
              sx={{ bgcolor: printTokens.white }}
            >
              {isCombinedEligible && (
                <ToggleButton value="combined" sx={{ px: 2, py: 0.5, fontWeight: 600, textTransform: "none" }}>
                  Combined
                </ToggleButton>
              )}
              {eligibleSections.map((sec) => (
                <ToggleButton
                  key={sec.sectionId}
                  value={String(sec.sectionId)}
                  sx={{ px: 2, py: 0.5, fontWeight: 600, textTransform: "none" }}
                >
                  {sec.sectionName}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
        )}

        <PrintTypography>
          <div className="coa-page">
          <div className="coa-head">
            <div>
              <div className="coa-title">{coaTitle}</div>
              <div className="coa-sub">
                {humanize(s.category)}
                {s.displayName ? <> · {s.displayName}</> : ""}
                {s.batchNumber ? ` · Batch: ${s.batchNumber}` : ""}
              </div>
            </div>
            <div className="coa-doc-id">
              {s.referenceNumber}<br />
              <SampleStabilityChip stability={s.stability} />
              Generated {generatedAt}
            </div>
          </div>

          {(activeSection ? sectionScope(s.certificate, activeSection.sectionId) : certificate)?.methodDocuments?.map((document, index) => (
            <SopMethodLine key={index} document={document} timeZone={s.labTimeZoneId} />
          ))}
          {newerRevisionNotices.map((notice) => (
            <SopRevisionNotice
              key={`${notice.newerSopRevision.revisionNumber}|${notice.newerSopRevision.effectiveDateUtc}`}
              newerSopRevision={notice.newerSopRevision}
              testNames={notice.testNames}
              timeZone={s.labTimeZoneId}
            />
          ))}

          {!isMultiSection ? (
            /* Single-section sample (sections.length <= 1) - EXACTLY as today */
            <>
              {matrix ? (
                <>
                  <div className="coa-id-strip">
                    <div><div className="il">Reference</div><div className="iv">{s.referenceNumber}</div></div>
                    <div><div className="il">Category</div><div className="iv">{humanize(s.category)}</div></div>
                    <div><div className="il">Batch / Control</div><div className="iv">{s.batchNumber ?? s.controlNumber}</div></div>
                    {s.grade && <div><div className="il">Grade</div><div className="iv">{s.grade}</div></div>}
                    <div><div className="il">Received</div><div className="iv">{d(s.receivedAt)}</div></div>
                  </div>

                  <div className="coa-section-h">Test Results by Location</div>
                  <CoaMatrixTable matrix={matrix} />
                </>
              ) : (
                <>
                  <div className="coa-item-strip">
                    <div className="coa-item-name-row">
                      <div>
                        <div className="coa-item-name">{s.displayName}</div>
                        <div className="coa-item-sub">{humanize(s.category)}</div>
                      </div>
                      {s.sampleQuantity && <div className="coa-item-qty">Qty: {s.sampleQuantity}</div>}
                    </div>
                    <div className="coa-dates-grid">
                      <div><div className="il">Batch No.</div><div className="iv">{s.batchNumber ?? "—"}</div></div>
                      {s.grade && <div><div className="il">Grade</div><div className="iv">{s.grade}</div></div>}
                      <div><div className="il">Mfg. Date</div><div className="iv">{d(s.mfgDate)}</div></div>
                      <div><div className="il">Exp. Date</div><div className="iv">{d(s.expDate)}</div></div>
                      <div><div className="il">Sampling / Arrival</div><div className="iv">{d(s.receivedAt)}</div></div>
                      <div><div className="il">Test Date</div><div className="iv">{d(s.preparation?.preparedAt ?? null)}</div></div>
                      <div><div className="il">Result Date</div><div className="iv">{d(certificate.resultDate)}</div></div>
                      <div><div className="il">QC No.</div><div className="iv">{s.controlNumber}</div></div>
                      <div><div className="il">Certificate Date</div><div className="iv">{d(s.approvedAt)}</div></div>
                    </div>
                  </div>

                  <div className="coa-section-h">Test Results</div>
                  <CoaSimpleTable simple={simple!} testOrders={s.testOrders} supportingRows={certificate.supportingRows} />

                  <div className="coa-section-h">Remarks</div>
                  {(() => {
                    const remarks = s.sections?.[0]?.certificateRemarks?.trim() || s.certificateRemarks?.trim() || null;
                    return (
                      <div className={`coa-remarks-box ${remarks ? "" : "is-empty"}`}>
                        {remarks ?? "No remarks."}
                      </div>
                    );
                  })()}
                </>
              )}

              <div
                className={`coa-overall ${
                  certificate.complies ? "" : "is-fail"
                }`}
              >
                <div className="ot">Overall Conclusion</div>
                <div className="od">
                  {certificate.conclusionText}
                </div>
              </div>

              <div className="coa-sig-strip">
                <SampleSignatureBlocks summary={s} isPropagatedOutcome={isPropagatedOutcome} />
              </div>
            </>
          ) : activeVariant === "combined" ? (
            /* Multi-section combined variant */
            <>
              {s.testOrders.some((t) => t.locations.length > 0 && !t.isSuperseded) ? (
                <div className="coa-id-strip">
                  <div><div className="il">Reference</div><div className="iv">{s.referenceNumber}</div></div>
                  <div><div className="il">Category</div><div className="iv">{humanize(s.category)}</div></div>
                  <div><div className="il">Batch / Control</div><div className="iv">{s.batchNumber ?? s.controlNumber}</div></div>
                  {s.grade && <div><div className="il">Grade</div><div className="iv">{s.grade}</div></div>}
                  <div><div className="il">Received</div><div className="iv">{d(s.receivedAt)}</div></div>
                </div>
              ) : (
                <div className="coa-item-strip">
                  <div className="coa-item-name-row">
                    <div>
                      <div className="coa-item-name">{s.displayName}</div>
                      <div className="coa-item-sub">{humanize(s.category)}</div>
                    </div>
                    {s.sampleQuantity && <div className="coa-item-qty">Qty: {s.sampleQuantity}</div>}
                  </div>
                  <div className="coa-dates-grid">
                    <div><div className="il">Batch No.</div><div className="iv">{s.batchNumber ?? "—"}</div></div>
                    {s.grade && <div><div className="il">Grade</div><div className="iv">{s.grade}</div></div>}
                    <div><div className="il">Mfg. Date</div><div className="iv">{d(s.mfgDate)}</div></div>
                    <div><div className="il">Exp. Date</div><div className="iv">{d(s.expDate)}</div></div>
                    <div><div className="il">Sampling / Arrival</div><div className="iv">{d(s.receivedAt)}</div></div>
                    <div><div className="il">Test Date</div><div className="iv">{d(s.preparation?.preparedAt ?? null)}</div></div>
                    <div><div className="il">Result Date</div><div className="iv">{d(certificate.resultDate)}</div></div>
                    <div><div className="il">QC No.</div><div className="iv">{s.controlNumber}</div></div>
                    <div><div className="il">Certificate Date</div><div className="iv">{d(computeCombinedCertificateDate(s))}</div></div>
                  </div>
                </div>
              )}

              {(() => {
                const sections = s.sections ?? [];
                return (
                  <>
                    {groupTestOrdersBySection(s.testOrders, sections).map((group) => {
                      const groupScope = sectionScope(s.certificate, group.sectionId);
                      const groupMatrix = groupScope?.matrix ?? null;
                      const groupSimple = groupScope?.simple ?? null;
                      // Only this lab's own not-applicable rows; supplier-stated and
                      // unscoped rows print once, after the last lab (below).
                      const groupSupporting = (groupScope?.supportingRows ?? []).filter((r) => r.sectionId != null);
                      const secDetail = sections.find((sec) => sec.sectionId === group.sectionId);
                      const secRemarks = secDetail?.certificateRemarks?.trim() || null;
                      // Closed lab (design.md §5.3): its still-open tests
                      // were cancelled at whatever step/stage they'd
                      // reached rather than judged - they never produced a
                      // result row, so the certificate built on the server
                      // never see them. List them explicitly instead of
                      // silently dropping them from the certificate.
                      const cancelledOrders = group.testOrders.filter((t) => t.status === "Cancelled" && !t.isSuperseded);

                      return (
                        <div key={group.sectionId} style={{ marginBottom: 24 }}>
                          <div className="coa-section-h" style={{ fontSize: 13, color: "var(--coa-ink)", marginBottom: 8 }}>
                            {group.sectionName} Test Results
                          </div>
                          {groupMatrix && <CoaMatrixTable matrix={groupMatrix} />}
                          {groupSimple && <CoaSimpleTable simple={groupSimple} testOrders={group.testOrders} supportingRows={groupSupporting} />}
                          {!groupSimple && groupSupporting.length > 0 && <SupportingRowsTable rows={groupSupporting} />}
                          {!groupMatrix && !groupSimple && groupSupporting.length === 0 && cancelledOrders.length === 0 && (
                            <div style={{ color: "var(--coa-ink3)", fontStyle: "italic", marginBottom: 12, fontSize: 12 }}>
                              No recorded results for this section.
                            </div>
                          )}
                          {cancelledOrders.length > 0 && (
                            <div style={{ marginTop: groupMatrix || groupSimple ? 8 : 0, marginBottom: 12, fontSize: 12, color: "var(--coa-ink3)" }}>
                              {cancelledOrders.map((t) => (
                                <div key={t.testOrderId}>
                                  {t.testDisplayName || t.testCode}: Not completed, testing closed
                                  {t.cancelledAtStep
                                    ? ` (${humanize(t.cancelledAtStep)}${t.cancelledAtStage != null ? `, stage ${t.cancelledAtStage}` : ""})`
                                    : ""}
                                  .
                                </div>
                              ))}
                            </div>
                          )}
                          <div style={{ marginTop: 10, marginBottom: 16 }}>
                            <div className="coa-section-h" style={{ fontSize: 11, marginBottom: 4 }}>
                              Remarks ({group.sectionName})
                            </div>
                            <div className={`coa-remarks-box ${secRemarks ? "" : "is-empty"}`} style={{ marginBottom: 12 }}>
                              {secRemarks ?? "No remarks."}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {(() => {
                      // Supplier-stated attributes (and not-applicable rows whose
                      // lab is unknown, or whose lab has no group above) belong to
                      // the material, not to one lab:
                      // once per combined certificate.
                      const shown = new Set(groupTestOrdersBySection(s.testOrders, sections).map((g) => g.sectionId));
                      const unscoped = certificate.supportingRows.filter((r) => r.sectionId == null || !shown.has(r.sectionId));
                      return unscoped.length > 0 ? <SupportingRowsTable rows={unscoped} /> : null;
                    })()}

                    {(() => {
                      const { complies, conclusionText: conclusion } = certificate;

                      return (
                        <div className={`coa-overall ${complies ? "" : "is-fail"}`}>
                          <div className="ot">Overall Conclusion</div>
                          <div className="od">{conclusion}</div>
                        </div>
                      );
                    })()}

                    <div
                      className="coa-sig-strip"
                      style={{
                        gridTemplateColumns: sections.length > 2 ? "repeat(auto-fit, minmax(200px, 1fr))" : "1fr 1fr"
                      }}
                    >
                      {sections.map((sec) => <SectionSignatureBlocks key={sec.sectionId} sec={sec} withContext isPropagatedOutcome={isPropagatedOutcome} />)}
                    </div>
                  </>
                );
              })()}
            </>
          ) : activeSection ? (
            /* Multi-section single-section variant */
            (() => {
              const secTests = filterTestOrdersBySection(s.testOrders, activeSection.sectionId);
              const secScope = sectionScope(s.certificate, activeSection.sectionId);
              const secMatrix = secScope?.matrix ?? null;
              const secSimple = secScope?.simple ?? null;
              const secRemarks = activeSection.certificateRemarks?.trim() || null;
              const complies = secScope?.complies ?? false;
              const conclusion = secScope?.conclusionText ?? "";

              return (
                <>
                  {secMatrix ? (
                    <>
                      <div className="coa-id-strip">
                        <div><div className="il">Reference</div><div className="iv">{s.referenceNumber}</div></div>
                        <div><div className="il">Category</div><div className="iv">{humanize(s.category)}</div></div>
                        <div><div className="il">Batch / Control</div><div className="iv">{s.batchNumber ?? s.controlNumber}</div></div>
                        {s.grade && <div><div className="il">Grade</div><div className="iv">{s.grade}</div></div>}
                        <div><div className="il">Received</div><div className="iv">{d(s.receivedAt)}</div></div>
                      </div>

                      <div className="coa-section-h">Test Results by Location</div>
                      <CoaMatrixTable matrix={secMatrix} />
                    </>
                  ) : secSimple ? (
                    <>
                      <div className="coa-item-strip">
                        <div className="coa-item-name-row">
                          <div>
                            <div className="coa-item-name">{s.displayName}</div>
                            <div className="coa-item-sub">{humanize(s.category)}</div>
                          </div>
                          {s.sampleQuantity && <div className="coa-item-qty">Qty: {s.sampleQuantity}</div>}
                        </div>
                        <div className="coa-dates-grid">
                          <div><div className="il">Batch No.</div><div className="iv">{s.batchNumber ?? "—"}</div></div>
                          {s.grade && <div><div className="il">Grade</div><div className="iv">{s.grade}</div></div>}
                          <div><div className="il">Mfg. Date</div><div className="iv">{d(s.mfgDate)}</div></div>
                          <div><div className="il">Exp. Date</div><div className="iv">{d(s.expDate)}</div></div>
                          <div><div className="il">Sampling / Arrival</div><div className="iv">{d(s.receivedAt)}</div></div>
                          <div><div className="il">Test Date</div><div className="iv">{d(s.preparation?.preparedAt ?? null)}</div></div>
                          <div><div className="il">Result Date</div><div className="iv">{d(secScope?.resultDate ?? null)}</div></div>
                          <div><div className="il">QC No.</div><div className="iv">{s.controlNumber}</div></div>
                          <div><div className="il">Certificate Date</div><div className="iv">{d(activeSection.approvedAt ?? s.approvedAt)}</div></div>
                        </div>
                      </div>

                      <div className="coa-section-h">Test Results</div>
                      <CoaSimpleTable simple={secSimple} testOrders={secTests} supportingRows={secScope?.supportingRows} />
                    </>
                  ) : (
                    <div style={{ padding: 24, textAlign: "center", color: "var(--coa-ink3)", fontStyle: "italic" }}>
                      A Certificate of Analysis is not available for this section - none of its tests have recorded results yet.
                    </div>
                  )}

                  <div className="coa-section-h">Remarks</div>
                  <div className={`coa-remarks-box ${secRemarks ? "" : "is-empty"}`}>
                    {secRemarks ?? "No remarks."}
                  </div>

                  <div className={`coa-overall ${complies ? "" : "is-fail"}`}>
                    <div className="ot">Overall Conclusion</div>
                    <div className="od">{conclusion}</div>
                  </div>

                  <div className="coa-sig-strip">
                    <SectionSignatureBlocks sec={activeSection} withContext={false} isPropagatedOutcome={isPropagatedOutcome} />
                  </div>
                </>
              );
            })()
          ) : null}

          <div className="coa-footer-note">
            This Certificate of Analysis is a controlled document generated by MicroLIMS. Any printed copy is uncontrolled.<br />
            Full test detail, per-location results, and incubation records are retained in the Sample Summary Report (Document ID: {s.referenceNumber}).
          </div>
          </div>
        </PrintTypography>

        <button className="print-btn no-print" onClick={() => window.print()}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <polyline points="6 9 6 2 18 2 18 9" />
            <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
            <rect x="6" y="14" width="12" height="8" />
          </svg>
          Print / Save PDF
        </button>
      </div>
    </PinnedLightTheme>
  );
}
