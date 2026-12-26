import { useCallback, useRef, useState } from "react";
import type { FocusEvent } from "react";
import { Alert, Box, Button, Checkbox, GlobalStyles, Link, Paper, Stack, TextField, Typography } from "@mui/material";
import { Link as RouterLink, useLocation, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { DraftGuard } from "../../components/DraftGuard";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import type { RegisterColumn } from "../../components/lab/RegisterTable";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { SectionTitle } from "../../components/SectionTitle";
import { SignatureDialog } from "../../components/SignatureDialog";
import type { SignatureDetails } from "../../components/SignatureDialog";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import type { DisposalItemDto, DisposalRequestDetailDto } from "../../services/retentionService";
import { serverMessage } from "../../utils/errorMessage";
import { RecordFacts } from "../stability/recordContext";
import { useReturnFocus } from "../stability/useReturnFocus";
import { useStabilityRead } from "../stability/useStabilityRead";
import { AddSamplesDialog } from "./AddSamplesDialog";
import { DisposeDialog, pendingItems } from "./DisposeDialog";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { formatLocation } from "./recordFacts";
import { backTo, pageHeading, positiveInt } from "./pageAddress";
import { DisposalProgress } from "./DisposalProgress";
import { UnknownRecord } from "./UnknownRecord";
import { Ellipsis, formatUtcTimestamp, idStyle, numericStyle, ReadState, RetentionForm, RetentionStatus } from "./RetentionFields";

const LIST = "/retention/disposal?tab=requests";

type DisposalModal =
  | { kind: "sign" }
  | { kind: "cancel" }
  | { kind: "add" }
  | { kind: "dispose" };

interface Signature {
  kind: "signRequest" | "signApprove";
  requestId: number;
  version: number;
  meaning: string;
  // Samples the signature disposes of, named on the Sign button.
  count: number;
  removals: { retainedSampleId: number; reason: string }[];
  details: SignatureDetails & Required<Pick<SignatureDetails, "reason">>;
}

function DisposalSignatures({ detail }: { detail: DisposalRequestDetailDto }) {
  const { t } = useTranslation("retention");
  if (detail.signatures.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" role="status">
        {t("disposal.noSignatures")}
      </Typography>
    );
  }
  return (
    <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
      {detail.signatures.map((sig) => (
        <li key={sig.id}>
          <strong>{sig.signer}</strong>
          {" · "}
          <time dateTime={sig.signedAtUtc} style={numericStyle}>
            {formatUtcTimestamp(sig.signedAtUtc)}
          </time>
          {" · "}
          <span>{sig.meaningText}</span>
          {sig.comment ? <> · {sig.comment}</> : null}
        </li>
      ))}
    </Box>
  );
}

export function DisposalRequestPage() {
  const { t } = useTranslation("retention");
  const { requestId = "" } = useParams();
  const back = backTo("/retention/disposal", useLocation().state, LIST);
  const id = positiveInt(requestId);
  if (id === undefined) return <UnknownRecord kind="request" back={back} />;
  const backLink = (
    <Link component={RouterLink} to={back} sx={{ alignSelf: "flex-start", py: 0.5 }}>
      {t("record.backToRequests")}
    </Link>
  );
  // Keyed by id: another request never starts with the previous one, or its typed reasons, on screen.
  return <DisposalRequestRecord key={id} id={id} backLink={backLink} />;
}

// What is destroyed stays on screen whatever view or column choice was saved.
const REQUIRED_COLUMNS = ["number", "removeCheck", "itemName", "remainingQuantity", "retentionEndDate", "locationCode", "itemStatus"];

const secondLine = { display: "block", color: "text.secondary" } as const;

function DisposalRequestRecord({ id, backLink }: { id: number; backLink: React.ReactNode }) {
  const { t } = useTranslation("retention");
  const { permissions, userId } = useAuth();
  const canManage = permissions.includes(PERMISSIONS.RETENTION_MANAGE);
  const canApprove = permissions.includes(PERMISSIONS.RETENTION_APPROVE_DISPOSAL);
  const canMove = permissions.includes(PERMISSIONS.RETENTION_MOVE);

  const load = useCallback((signal: AbortSignal) => retentionService.getDisposalRequest(id, signal), [id]);
  const loadSections = useCallback((signal: AbortSignal) => laboratorySectionService.getSections(signal), []);
  const read = useStabilityRead(load);
  const sectionsRead = useStabilityRead(loadSections);
  // The answer to a write is the server's state too: use it until a newer read arrives.
  const [answer, setAnswer] = useState<DisposalRequestDetailDto>();
  const useAnswer = answer !== undefined && (!read.data || answer.summary.version > read.data.summary.version);
  const detail = useAnswer ? answer : read.data;
  const blocked = read.stale && !useAnswer;
  const focus = useReturnFocus(blocked, pageHeading);
  useBreadcrumb(detail?.summary.number ?? null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [modal, setModal] = useState<DisposalModal | null>(null);
  // Two reasons: what was typed for the request is never offered as the approval's.
  const [requestReason, setRequestReason] = useState("");
  const [approvalReason, setApprovalReason] = useState("");
  const [removalReasons, setRemovalReasons] = useState<Record<number, string>>({});
  const [markedRemovalIds, setMarkedRemovalIds] = useState<number[]>([]);
  const [cancelReason, setCancelReason] = useState("");
  // Kept after the window closes, so that it does not change while it fades.
  const [signature, setSignature] = useState<Signature | null>(null);
  const [removeTarget, setRemoveTarget] = useState<DisposalItemDto | null>(null);
  const [busy, setBusy] = useState(false);

  const barRef = useRef<HTMLDivElement | null>(null);
  const [barHeight, setBarHeight] = useState(0);
  const barObserver = useRef<ResizeObserver | null>(null);
  // The bar grows with a long reason or a notice, and the space kept free for focused controls grows with it.
  const attachBar = useCallback((bar: HTMLDivElement | null) => {
    barObserver.current?.disconnect();
    barRef.current = bar;
    if (!bar) return;
    setBarHeight(bar.offsetHeight);
    if (typeof ResizeObserver === "undefined") return;
    barObserver.current = new ResizeObserver(() => setBarHeight(bar.offsetHeight));
    barObserver.current.observe(bar);
  }, []);
  /** The browser leaves a half-covered control where it is when Tab reaches it: move it clear of the approval bar. */
  function keepClearOfBar(event: FocusEvent<HTMLElement>) {
    const bar = barRef.current;
    const control = event.target;
    if (!bar || getComputedStyle(bar).position !== "sticky" || bar.contains(control) || !event.currentTarget.contains(control)) return;
    const covered = control.getBoundingClientRect().bottom > bar.getBoundingClientRect().top;
    if (covered && control.matches(":focus-visible")) control.scrollIntoView({ block: "nearest" });
  }

  function saved() {
    setModal(null);
    read.retry();
    focus.restore();
  }

  function clearEntries() {
    setRequestReason("");
    setApprovalReason("");
    setMarkedRemovalIds([]);
    setRemovalReasons({});
  }

  function toggleQaRemoval(sampleId: number, checked: boolean) {
    setMarkedRemovalIds((prev) => (checked ? [...new Set([...prev, sampleId])] : prev.filter((x) => x !== sampleId)));
    // Marking again starts with an empty reason.
    if (!checked) setRemovalReasons((prev) => ({ ...prev, [sampleId]: "" }));
  }

  const status = detail?.summary.status;
  const isSelfApprover =
    detail?.summary.requestedByUserId !== null && detail?.summary.requestedByUserId === userId;
  const approving = canApprove && status === "Requested" && !isSelfApprover;
  const drafting = canManage && status === "Draft";
  // A mark on a sample that has left the request is dropped.
  const removalIds = markedRemovalIds.filter((sampleId) =>
    detail?.items.some((i) => i.retainedSampleId === sampleId && i.removedReason === null)
  );
  const hasItems = (detail?.items.length ?? 0) > 0;
  const dirty =
    (drafting && hasItems && requestReason !== "") || (approving && (approvalReason !== "" || removalIds.length > 0));
  // Named by number: with more than one table page the marked row may not be on screen.
  const missingReason = (detail?.items ?? [])
    .filter((i) => removalIds.includes(i.retainedSampleId) && !(removalReasons[i.retainedSampleId] ?? "").trim())
    .map((i) => i.number);

  const sectionName = detail
    ? (sectionsRead.data?.find((s) => s.sectionId === detail.summary.sectionId)?.sectionName ?? `#${detail.summary.sectionId}`)
    : "";

  const showsDisposal = status === "Approved" || status === "Closed";
  const showsRemovalReason = detail?.items.some((i) => i.removedReason !== null) ?? false;

  const disposalColumns: RegisterColumn<DisposalItemDto>[] = [
    {
      key: "method",
      label: t("disposal.method"),
      sortable: true,
      render: (item) => (item.method ? <Ellipsis value={item.method} maxWidth={130} /> : "—")
    },
    {
      key: "disposedAtUtc",
      label: t("disposal.disposedAt"),
      sortable: true,
      render: (item) =>
        item.disposedAtUtc ? (
          <Box component="span" sx={{ ...numericStyle, display: "inline-block", maxWidth: 120 }}>
            {formatUtcTimestamp(item.disposedAtUtc)}
          </Box>
        ) : (
          "—"
        )
    }
  ];

  const disposing = pendingItems(detail?.items ?? []).filter((i) => !removalIds.includes(i.retainedSampleId));

  /** No retention end is not a verdict: it is said, for the samples that would be destroyed. */
  const noEndDate = (items: DisposalItemDto[]) => {
    const numbers = items.filter((i) => i.retentionEndDate === null).map((i) => i.number);
    return numbers.length > 0 ? t("disposal.noEndDate", { numbers: numbers.join(", ") }) : undefined;
  };
  const noEndDateAction = (items: DisposalItemDto[]) => {
    const numbers = items.filter((i) => i.retentionEndDate === null).map((i) => i.number);
    return numbers.length > 0 ? t("disposal.noEndDateAction", { numbers: numbers.join(", ") }) : undefined;
  };
  const noEndDateTitle = (items: DisposalItemDto[]) => {
    const count = items.filter((i) => i.retentionEndDate === null).length;
    return count > 0 ? t("disposal.noEndDateTitle", { count }) : undefined;
  };

  /** Freezes what the window shows and what it will send, at the moment it opens. */
  function openSignature(kind: Signature["kind"]) {
    if (!detail) return;
    const approval = kind === "signApprove";
    const removals = approval
      ? removalIds.map((sampleId) => ({ retainedSampleId: sampleId, reason: (removalReasons[sampleId] ?? "").trim() }))
      : [];
    const reason = (approval ? approvalReason : requestReason).trim();
    // Each reason is part of what is signed, so the window shows it whatever table page is open behind it.
    const removed = removals.map(
      (removal) => `${detail.items.find((i) => i.retainedSampleId === removal.retainedSampleId)?.number}: ${removal.reason}`
    );
    setSignature({
      kind,
      requestId: detail.summary.id,
      version: detail.summary.version,
      meaning: approval ? detail.signatureMeanings.DisposalApproved : detail.signatureMeanings.DisposalRequested,
      removals,
      count: disposing.length,
      details: {
        facts: [
          { label: t("disposal.requestNumber"), value: detail.summary.number },
          { label: t("fields.section"), value: sectionName },
          { label: t("disposal.toDispose"), value: String(disposing.length) },
          ...(approval
            ? [
                {
                  label: t("disposal.removedAtApproval"),
                  value: [String(removed.length), ...removed].join("\n")
                }
              ]
            : [])
        ],
        reason: { label: t(approval ? "disposal.approvalReason" : "disposal.requestReason"), value: reason },
        warning: noEndDateAction(disposing),
        warningTitle: noEndDateTitle(disposing)
      }
    });
    setModal({ kind: "sign" });
  }

  const requestFacts = detail
    ? [
        { label: t("disposal.requestNumber"), value: detail.summary.number },
        { label: t("fields.section"), value: sectionName }
      ]
    : [];

  return (
    <LabPage title={detail?.summary.number ?? t("record.requestTitle")}>
      {backLink}
      <DraftGuard dirty={dirty} guardSearch={false} />
      <PartialOutageBanner sources={sectionsRead.error ? [t("fields.section")] : []} onRetry={sectionsRead.retry} />

      {actionError && (
        <Alert severity="error" role="alert" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      {read.error !== undefined && !useAnswer && <ReadState error={read.error} retry={read.retry} />}

      {!detail ? (
        read.error === undefined && <ReadState />
      ) : (
        <Box aria-busy={read.loading || undefined} onFocusCapture={(event) => {
          focus.onFocusCapture(event);
          keepClearOfBar(event);
        }}>
          <Stack spacing={2}>
            {blocked && read.loading && (
              <Typography variant="body2" role="status">{t("record.updating")}</Typography>
            )}
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
              <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <RetentionStatus value={detail.summary.status} />
                <Typography variant="body2">
                  <Box component="span" sx={{ color: "text.secondary" }}>{t("fields.section")}: </Box>
                  {sectionName}
                </Typography>
              </Stack>
              <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
                {drafting && (
                  <Button variant="outlined" disabled={blocked} onClick={() => setModal({ kind: "add" })}>
                    {t("disposal.addSamples")}
                  </Button>
                )}
                {canManage && (status === "Draft" || status === "Requested") && (
                  <Button
                    color="error"
                    variant="outlined"
                    // On the page background the red text misses 4.5:1.
                    sx={{ bgcolor: "background.paper" }}
                    disabled={blocked}
                    onClick={() => {
                      setCancelReason("");
                      setModal({ kind: "cancel" });
                    }}
                  >
                    {t("disposal.cancelRequest")}
                  </Button>
                )}
                {canMove && status === "Approved" && pendingItems(detail.items).length > 0 && (
                  <Button variant="contained" disabled={blocked} onClick={() => setModal({ kind: "dispose" })}>
                    {t("disposal.disposeCount", { count: pendingItems(detail.items).length })}
                  </Button>
                )}
              </Stack>
            </Stack>

            {status === "Closed" && <Alert severity="success">{t("disposal.autoClosedNotice")}</Alert>}
            {canApprove && status === "Requested" && isSelfApprover && (
              <Alert severity="info">{t("disposal.independentApproval")}</Alert>
            )}

            <DisposalProgress detail={detail} />

            {/* Eight or nine columns: narrower cells keep them on a desk screen. */}
            <Box sx={{ "& .MuiTableCell-root": { px: 1 } }}>
              <RegisterTable<DisposalItemDto>
                requiredColumns={REQUIRED_COLUMNS}
                label={t("disposal.itemsTitle")}
                tableKey="retention.disposalItems"
                rows={detail.items}
                getRowId={(item) => item.retainedSampleId}
                empty={{ title: t("disposal.itemsEmpty") }}
                columns={[
                  {
                    key: "number",
                    label: t("register.number"),
                    sortable: true,
                    render: (item) => (
                      <Box sx={{ whiteSpace: "nowrap" }}>
                        <Link
                          component={RouterLink}
                          to={`/retention/samples/${item.retainedSampleId}`}
                          sx={{ ...idStyle, display: "inline-block", py: 0.5 }}
                        >
                          {item.number}
                        </Link>
                        <Typography variant="caption" sx={{ ...secondLine, ...idStyle }}>
                          {item.sampleReferenceNumber}
                        </Typography>
                      </Box>
                    )
                  },
                  ...(canApprove && detail.summary.status === "Requested" && !isSelfApprover
                    ? [
                        {
                          key: "removeCheck",
                          label: t("disposal.removeAtApproval"),
                          render: (item: DisposalItemDto) => (
                            <Box sx={{ minWidth: markedRemovalIds.includes(item.retainedSampleId) ? 180 : undefined }}>
                              <Checkbox
                                size="small"
                                checked={markedRemovalIds.includes(item.retainedSampleId)}
                                onChange={(e) => toggleQaRemoval(item.retainedSampleId, e.target.checked)}
                                slotProps={{
                                  input: {
                                    "aria-label": t("disposal.removeSampleAria", { number: item.number })
                                  }
                                }}
                              />
                              {markedRemovalIds.includes(item.retainedSampleId) && (
                                <TextField
                                  required
                                  fullWidth
                                  multiline
                                  size="small"
                                  label={t("disposal.removedReason")}
                                  slotProps={{
                                    htmlInput: { "aria-label": t("disposal.removalReasonFor", { number: item.number }) }
                                  }}
                                  value={removalReasons[item.retainedSampleId] ?? ""}
                                  onChange={(e) =>
                                    setRemovalReasons((prev) => ({ ...prev, [item.retainedSampleId]: e.target.value }))
                                  }
                                />
                              )}
                            </Box>
                          )
                        }
                      ]
                    : []),
                  {
                    key: "itemName",
                    label: t("register.item"),
                    sortable: true,
                    exportValue: (item) => [item.itemName, item.batchNumber].filter(Boolean).join(" · "),
                    render: (item) => (
                      <Box>
                        {/* In full: this is what gets destroyed. */}
                        <Box component="span" sx={{ display: "block", overflowWrap: "anywhere", minWidth: 150 }}>
                          {item.itemName ?? "—"}
                        </Box>
                        <Typography variant="caption" sx={{ ...secondLine, ...idStyle, whiteSpace: "nowrap" }}>
                          {item.batchNumber ?? "—"}
                        </Typography>
                      </Box>
                    )
                  },
                  {
                    key: "remainingQuantity",
                    label: t("record.quantity"),
                    sortable: true,
                    numeric: true,
                    nowrap: true,
                    exportValue: (item) => `${item.remainingQuantity} ${item.unit}`,
                    render: (item) => (
                      <Box component="span" sx={numericStyle}>
                        {`${item.remainingQuantity} ${item.unit}`}
                      </Box>
                    )
                  },
                  {
                    key: "retentionEndDate",
                    label: t("register.retentionEndDate"),
                    sortable: true,
                    render: (item) =>
                      item.retentionEndDate ? (
                        <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>
                          {formatLabCalendarDate(item.retentionEndDate)}
                        </Box>
                      ) : (
                        t("common:retentionPeriodNotSet")
                      )
                  },
                  {
                    key: "locationCode",
                    label: t("fields.location"),
                    sortable: true,
                    exportValue: (item) => formatLocation(item.locationCode, item.position),
                    render: (item) => (
                      <Box sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                        <span>{item.locationCode ?? "—"}</span>
                        {item.position && (
                          <Typography variant="caption" sx={{ ...secondLine, ...idStyle }}>
                            {`(${item.position})`}
                          </Typography>
                        )}
                      </Box>
                    )
                  },
                  {
                    key: "itemStatus",
                    label: t("fields.status"),
                    sortable: true,
                    sortValue: (item) => (item.removedReason ? "Removed" : item.disposedAtUtc ? "Disposed" : "Pending"),
                    render: (item) =>
                      item.removedReason ? (
                        <RetentionStatus value="Removed" />
                      ) : item.disposedAtUtc ? (
                        <RetentionStatus value="Disposed" />
                      ) : (
                        <RetentionStatus value="Pending" />
                      )
                  },
                  ...(showsDisposal ? disposalColumns : []),
                  ...(showsRemovalReason
                    ? [
                        {
                          key: "removedReason",
                          label: t("disposal.removedReason"),
                          sortable: true,
                          render: (item: DisposalItemDto) =>
                            item.removedReason ? <Ellipsis value={item.removedReason} /> : "—"
                        }
                      ]
                    : [])
                ]}
                rowActions={
                  canManage && detail.summary.status === "Draft" && !blocked
                    ? (item) => [
                        {
                          label: t("disposal.removeItem"),
                          danger: true,
                          onClick: () => setRemoveTarget(item)
                        }
                      ]
                    : undefined
                }
              />
            </Box>

            {canManage && detail.summary.status === "Draft" && detail.items.length > 0 && (
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
                <TextField
                  required
                  fullWidth
                  multiline
                  maxRows={4}
                  label={t("disposal.requestReason")}
                  value={requestReason}
                  onChange={(e) => setRequestReason(e.target.value)}
                />
                <Button
                  variant="contained"
                  disabled={blocked || !requestReason.trim()}
                  onClick={() => openSignature("signRequest")}
                  sx={{ whiteSpace: "nowrap" }}
                >
                  {t("disposal.requestSignButton")}
                </Button>
              </Stack>
            )}

            {canApprove && status === "Requested" && !isSelfApprover && noEndDate(disposing) && (
              <Alert severity="info">{noEndDate(disposing)}</Alert>
            )}

            {canApprove && status === "Requested" && !isSelfApprover && (
              // Stays at the bottom of a long list; on a low screen (keyboard open) it would cover the page.
              <Box
                ref={attachBar}
                sx={{
                  position: "sticky",
                  bottom: { xs: -16, sm: -24 },
                  zIndex: 2,
                  bgcolor: "background.default",
                  borderTop: 1,
                  borderColor: "divider",
                  py: 1.5,
                  "@media (max-height: 500px)": { position: "static" }
                }}
              >
                {/* Focused controls scroll clear of the bar. */}
                <GlobalStyles
                  styles={{
                    "main#main-content": { scrollPaddingBottom: barHeight + 24 },
                    "@media (max-height: 500px)": { "main#main-content": { scrollPaddingBottom: 0 } }
                  }}
                />
                {disposing.length === 0 && (
                  <Typography variant="body2" role="status" sx={{ mb: 1, fontWeight: 700 }}>
                    {t("disposal.nothingDisposed")}
                  </Typography>
                )}
                <Box role="status">
                  {missingReason.length > 0 && (
                    <Typography variant="body2" sx={{ mb: 1.5 }}>
                      {t("disposal.missingRemovalReason", { numbers: missingReason.join(", ") })}
                    </Typography>
                  )}
                </Box>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
                  <TextField
                    required
                    fullWidth
                    multiline
                    maxRows={3}
                    label={t("disposal.approvalReason")}
                    value={approvalReason}
                    onChange={(e) => setApprovalReason(e.target.value)}
                  />
                  <Button
                    variant="contained"
                    disabled={blocked || !approvalReason.trim() || missingReason.length > 0}
                    onClick={() => openSignature("signApprove")}
                    sx={{ whiteSpace: "nowrap" }}
                  >
                    {t("disposal.approveCount", { count: disposing.length })}
                  </Button>
                </Stack>
              </Box>
            )}

            <Paper variant="outlined" component="section" aria-label={t("disposal.signaturesTitle")} sx={{ p: 2 }}>
              <SectionTitle>{t("disposal.signaturesTitle")}</SectionTitle>
              <DisposalSignatures detail={detail} />
            </Paper>
          </Stack>
        </Box>
      )}

      {modal?.kind === "add" && detail && (
        <AddSamplesDialog detail={detail} close={() => setModal(null)} added={saved} />
      )}

      {modal?.kind === "cancel" && detail && (
        <RetentionForm
          destructive
          title={t("disposal.cancelRequest")}
          submitLabel={t("disposal.cancelRequest")}
          close={() => setModal(null)}
          dirty={cancelReason !== ""}
          disabled={!cancelReason.trim()}
          submit={async () => {
            await retentionService.cancelDisposal(detail.summary.id, detail.summary.version, cancelReason.trim());
            clearEntries();
            saved();
          }}
        >
          <RecordFacts facts={requestFacts} />
          <TextField
            required
            multiline
            rows={2}
            label={t("fields.reason")}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
        </RetentionForm>
      )}

      {modal?.kind === "dispose" && detail && (
        <DisposeDialog
          detail={detail}
          onRecorded={(next) => {
            setAnswer(next);
            read.retry();
          }}
          onReload={async () => {
            const fresh = await retentionService.getDisposalRequest(id);
            setAnswer(fresh);
            return fresh;
          }}
          onClose={() => {
            setModal(null);
            // Only now: while the window is open the focus belongs in it.
            focus.restore();
          }}
        />
      )}

      {signature && (
        <SignatureDialog
          open={modal?.kind === "sign"}
          focusCancel={signature.kind === "signApprove"}
          details={signature.details}
          stepName={t(signature.kind === "signRequest" ? "disposal.stepRequest" : "disposal.stepApprove")}
          confirmLabel={t(signature.kind === "signRequest" ? "disposal.signRequestCount" : "disposal.signApproveCount", { count: signature.count })}
          meaningStatement={signature.meaning}
          onCancel={() => setModal(null)}
          onConfirm={async (password) => {
            const reason = signature.details.reason.value;
            if (signature.kind === "signRequest") {
              await retentionService.requestDisposal(signature.requestId, signature.version, { password, reason });
            } else {
              await retentionService.approveDisposal(signature.requestId, signature.version, {
                password,
                reason,
                removals: signature.removals.length > 0 ? signature.removals : null
              });
            }
            clearEntries();
            saved();
          }}
        />
      )}

      <ConfirmationDialog
        open={Boolean(removeTarget)}
        destructive
        title={t("disposal.removeItem")}
        message={
          removeTarget && detail
            ? t("disposal.removeItemConfirmNamed", { number: removeTarget.number, request: detail.summary.number })
            : ""
        }
        loading={busy}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!detail || !removeTarget) return;
          setBusy(true);
          setActionError(null);
          try {
            await retentionService.removeDisposalItem(
              detail.summary.id,
              detail.summary.version,
              removeTarget.retainedSampleId
            );
            setRemoveTarget(null);
            saved();
          } catch (e) {
            const msg = serverMessage(e) ?? t("saveError");
            setActionError(msg);
            toast.error(msg);
            setRemoveTarget(null);
          } finally {
            setBusy(false);
          }
        }}
      />
    </LabPage>
  );
}
