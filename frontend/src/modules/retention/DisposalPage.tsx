import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, Checkbox, Paper, Stack, TextField, Typography } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { SectionTitle } from "../../components/SectionTitle";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import type {
  DisposalItemDto,
  DisposalRequestDetailDto,
  DisposalRequestSummaryDto,
  RetainedSampleSummaryDto
} from "../../services/retentionService";
import { serverMessage } from "../../utils/errorMessage";
import { Choice, Ellipsis, formatUtcTimestamp, idStyle, numericStyle, ReadState, RetentionForm, RetentionStatus } from "./RetentionFields";
import { RetentionScanInput } from "./RetentionScanInput";
import { useRetentionRead } from "./useRetentionRead";

type DisposalModal =
  | { kind: "create" }
  | { kind: "signRequest"; reason: string }
  | { kind: "signApprove"; reason: string; removals: { retainedSampleId: number; reason: string }[] }
  | { kind: "cancel" }
  | { kind: "dispose" };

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

export function DisposalPage() {
  const { t } = useTranslation("retention");
  const { permissions, userId } = useAuth();
  const canManage = permissions.includes(PERMISSIONS.RETENTION_MANAGE);
  const canApprove = permissions.includes(PERMISSIONS.RETENTION_APPROVE_DISPOSAL);
  const canMove = permissions.includes(PERMISSIONS.RETENTION_MOVE);
  const [searchParams, setSearchParams] = useSearchParams();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const initialRequestId = searchParams.get("requestId");
  const [selectedRequestId, setSelectedRequestId] = useState<number | null>(
    initialRequestId && Number.isFinite(Number(initialRequestId)) ? Number(initialRequestId) : null
  );
  const [selectedDueIds, setSelectedDueIds] = useState<number[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modal, setModal] = useState<DisposalModal | null>(null);
  const [createSectionId, setCreateSectionId] = useState("");
  const [signReason, setSignReason] = useState("");
  const [removalReasons, setRemovalReasons] = useState<Record<number, string>>({});
  const [markedRemovalIds, setMarkedRemovalIds] = useState<number[]>([]);
  const [cancelReason, setCancelReason] = useState("");
  const [disposeMethod, setDisposeMethod] = useState("");
  const [resolvedDisposeScan, setResolvedDisposeScan] = useState<{
    id: number;
    code: string;
    displayName: string;
    raw: string;
  } | null>(null);
  const [disposePickId, setDisposePickId] = useState("");
  const [removeTarget, setRemoveTarget] = useState<DisposalItemDto | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDue = useCallback((signal: AbortSignal) => retentionService.dueForDisposal(signal), []);
  const loadRequests = useCallback(
    (signal: AbortSignal) => retentionService.listDisposalRequests({ page, pageSize }, signal),
    [page, pageSize]
  );
  const loadSections = useCallback((signal: AbortSignal) => laboratorySectionService.getSections(signal), []);
  const loadDetail = useCallback(
    (signal: AbortSignal): Promise<DisposalRequestDetailDto | null> =>
      selectedRequestId !== null ? retentionService.getDisposalRequest(selectedRequestId, signal) : Promise.resolve(null),
    [selectedRequestId]
  );

  const dueRead = useRetentionRead(loadDue);
  const requestsRead = useRetentionRead(loadRequests);
  const sectionsRead = useRetentionRead(loadSections);
  const detailRead = useRetentionRead(loadDetail);

  useEffect(() => {
    const reqParam = searchParams.get("requestId");
    if (reqParam && Number.isFinite(Number(reqParam))) {
      setSelectedRequestId(Number(reqParam));
    }
  }, [searchParams]);

  const sectionNames = useMemo(
    () => new Map((sectionsRead.result?.data ?? []).map((s) => [s.sectionId, s.sectionName])),
    [sectionsRead.result?.data]
  );

  const detail = detailRead.result?.data ?? null;
  const dueRows = dueRead.result?.data ?? [];

  function openRequest(id: number) {
    if (selectedRequestId === id) {
      detailRead.retry();
    } else {
      setSelectedRequestId(id);
    }
    setActionError(null);
    setMarkedRemovalIds([]);
    setRemovalReasons({});
    setSignReason("");
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("requestId", String(id));
      return next;
    });
  }

  function refreshAll() {
    dueRead.retry();
    requestsRead.retry();
    if (selectedRequestId !== null) detailRead.retry();
  }

  function toggleDueSelection(id: number, checked: boolean) {
    setSelectedDueIds((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  }

  function toggleQaRemoval(sampleId: number, checked: boolean) {
    setMarkedRemovalIds((prev) => (checked ? [...new Set([...prev, sampleId])] : prev.filter((x) => x !== sampleId)));
  }

  async function handleAddSelectedToDraft() {
    if (!detail || selectedDueIds.length === 0) return;
    setBusy(true);
    setActionError(null);
    try {
      await retentionService.addDisposalItems(detail.summary.id, detail.summary.version, selectedDueIds);
      setSelectedDueIds([]);
      refreshAll();
    } catch (e) {
      const msg = serverMessage(e) ?? t("saveError");
      setActionError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  const isSelfApprover =
    detail?.summary.requestedByUserId !== null && detail?.summary.requestedByUserId === userId;
  const pendingDisposeItems = useMemo(
    () => (detail?.items ?? []).filter((i) => i.removedReason === null && i.disposedAtUtc === null),
    [detail?.items]
  );

  const outageSources = [
    ...(dueRead.result?.error && requestsRead.result?.data ? [t("disposal.dueTitle")] : []),
    ...(requestsRead.result?.error && dueRead.result?.data ? [t("disposal.requestsTitle")] : []),
    ...(sectionsRead.result?.error ? [t("fields.section")] : [])
  ];

  const removalsMissingReason = markedRemovalIds.some((id) => !(removalReasons[id] ?? "").trim());

  return (
    <LabPage title={t("disposal.title")} subtitle={t("disposal.subtitle")}>
      <PartialOutageBanner
        sources={outageSources}
        onRetry={() => {
          if (dueRead.result?.error) dueRead.retry();
          if (requestsRead.result?.error) requestsRead.retry();
          if (sectionsRead.result?.error) sectionsRead.retry();
        }}
      />

      {actionError && (
        <Alert severity="error" role="alert" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      <Box component="section" aria-label={t("disposal.dueTitle")}>
        <Stack direction="row" spacing={2} sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
          <SectionTitle>{t("disposal.dueTitle")}</SectionTitle>
          {canManage && (
            <Stack direction="row" spacing={1}>
              {detail?.summary.status === "Draft" && (
                <Button
                  variant="outlined"
                  disabled={selectedDueIds.length === 0 || busy}
                  onClick={() => void handleAddSelectedToDraft()}
                >
                  {t("disposal.addToDraft", { number: detail.summary.number })}
                </Button>
              )}
              <Button
                variant="contained"
                onClick={() => {
                  const first = dueRows.find((r) => selectedDueIds.includes(r.id));
                  setCreateSectionId(first ? String(first.sectionId) : "");
                  setModal({ kind: "create" });
                }}
              >
                {t("disposal.newRequest")}
              </Button>
            </Stack>
          )}
        </Stack>

        {dueRead.result?.error ? (
          <ReadState error={dueRead.result.error} retry={dueRead.retry} />
        ) : (
          <RegisterTable<RetainedSampleSummaryDto>
            tableKey="retention.due"
            rows={dueRows}
            loading={!dueRead.result}
            getRowId={(row) => row.id}
            empty={{ title: t("disposal.dueEmpty") }}
            columns={[
              ...(canManage
                ? [
                    {
                      key: "select",
                      label: t("disposal.selectColumn"),
                      render: (row: RetainedSampleSummaryDto) => (
                        <Checkbox
                          size="small"
                          checked={selectedDueIds.includes(row.id)}
                          onChange={(e) => toggleDueSelection(row.id, e.target.checked)}
                          slotProps={{
                            input: {
                              "aria-label": t("disposal.selectSampleAria", { number: row.number })
                            }
                          }}
                        />
                      )
                    }
                  ]
                : []),
              {
                key: "number",
                label: t("register.number"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={idStyle}>
                    {row.number}
                  </Box>
                )
              },
              {
                key: "sampleReferenceNumber",
                label: t("register.sampleRef"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={idStyle}>
                    {row.sampleReferenceNumber}
                  </Box>
                )
              },
              {
                key: "itemName",
                label: t("register.item"),
                sortable: true,
                render: (row) => (row.itemName ? <Ellipsis value={row.itemName} /> : "—")
              },
              {
                key: "batchNumber",
                label: t("register.batch"),
                sortable: true,
                render: (row) => row.batchNumber ?? "—"
              },
              {
                key: "retentionEndDate",
                label: t("register.retentionEndDate"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={numericStyle}>
                    {row.retentionEndDate ?? t("common:retentionPeriodNotSet")}
                  </Box>
                )
              },
              {
                key: "status",
                label: t("fields.status"),
                sortable: true,
                render: (row) => <RetentionStatus value={row.status} />
              }
            ]}
          />
        )}
      </Box>

      <Box component="section" aria-label={t("disposal.requestsTitle")}>
        <SectionTitle>{t("disposal.requestsTitle")}</SectionTitle>
        {requestsRead.result?.error ? (
          <ReadState error={requestsRead.result.error} retry={requestsRead.retry} />
        ) : (
          <RegisterTable<DisposalRequestSummaryDto>
            tableKey="retention.disposalRequests"
            rows={requestsRead.result?.data?.items ?? []}
            loading={!requestsRead.result}
            getRowId={(row) => row.id}
            empty={{ title: t("disposal.requestsEmpty") }}
            columns={[
              {
                key: "number",
                label: t("disposal.requestNumber"),
                render: (row) => (
                  <Button size="small" sx={idStyle} onClick={() => openRequest(row.id)}>
                    {row.number}
                  </Button>
                )
              },
              {
                key: "sectionId",
                label: t("fields.section"),
                render: (row) => sectionNames.get(row.sectionId) ?? `#${row.sectionId}`
              },
              {
                key: "status",
                label: t("fields.status"),
                render: (row) => <RetentionStatus value={row.status} />
              }
            ]}
            rowActions={(row) => [
              {
                label: t("disposal.openRequest"),
                onClick: () => openRequest(row.id)
              }
            ]}
            serverPaged={{
              page: (requestsRead.result?.data?.page ?? page) - 1,
              pageSize,
              totalCount: requestsRead.result?.data?.totalCount ?? 0,
              onPageChange: (next) => setPage(next + 1),
              onPageSizeChange: (size) => {
                setPageSize(size);
                setPage(1);
              }
            }}
          />
        )}
      </Box>

      {selectedRequestId !== null && (
        <Box component="section" aria-label={t("disposal.detailTitle")}>
          <SectionTitle>{t("disposal.detailTitle")}</SectionTitle>
          {detailRead.result?.error ? (
            <ReadState error={detailRead.result.error} retry={detailRead.retry} />
          ) : !detail ? (
            <ReadState />
          ) : (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack spacing={2}>
                <Stack
                  direction={{ xs: "column", sm: "row" }}
                  spacing={2}
                  sx={{ justifyContent: "space-between", alignItems: { sm: "center" } }}
                >
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                    <Typography component="h3" variant="h6" sx={idStyle}>
                      {detail.summary.number}
                    </Typography>
                    <RetentionStatus value={detail.summary.status} />
                    <Typography variant="body2" color="text.secondary">
                      {sectionNames.get(detail.summary.sectionId) ?? `#${detail.summary.sectionId}`}
                    </Typography>
                  </Stack>
                  <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
                    {canManage &&
                      (detail.summary.status === "Draft" || detail.summary.status === "Requested") && (
                        <Button
                          color="error"
                          variant="outlined"
                          onClick={() => {
                            setCancelReason("");
                            setModal({ kind: "cancel" });
                          }}
                        >
                          {t("disposal.cancelRequest")}
                        </Button>
                      )}
                    {canMove && detail.summary.status === "Approved" && pendingDisposeItems.length > 0 && (
                      <Button
                        variant="contained"
                        onClick={() => {
                          setDisposeMethod("");
                          setResolvedDisposeScan(null);
                          setDisposePickId("");
                          setModal({ kind: "dispose" });
                        }}
                      >
                        {t("disposal.disposeAction")}
                      </Button>
                    )}
                  </Stack>
                </Stack>

                {detail.summary.status === "Closed" && (
                  <Alert severity="success">{t("disposal.autoClosedNotice")}</Alert>
                )}

                {canApprove && detail.summary.status === "Requested" && isSelfApprover && (
                  <Alert severity="info">{t("disposal.independentApproval")}</Alert>
                )}

                <RegisterTable<DisposalItemDto>
                  tableKey="retention.disposalItems"
                  rows={detail.items}
                  getRowId={(item) => item.retainedSampleId}
                  empty={{ title: t("disposal.itemsEmpty") }}
                  columns={[
                    ...(canApprove && detail.summary.status === "Requested" && !isSelfApprover
                      ? [
                          {
                            key: "removeCheck",
                            label: t("disposal.removeAtApproval"),
                            render: (item: DisposalItemDto) => (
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
                            )
                          }
                        ]
                      : []),
                    {
                      key: "number",
                      label: t("register.number"),
                      sortable: true,
                      render: (item) => (
                        <Box component="span" sx={idStyle}>
                          {item.number}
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
                    {
                      key: "method",
                      label: t("disposal.method"),
                      sortable: true,
                      render: (item) => (item.method ? <Ellipsis value={item.method} /> : "—")
                    },
                    {
                      key: "disposedAtUtc",
                      label: t("disposal.disposedAt"),
                      sortable: true,
                      render: (item) =>
                        item.disposedAtUtc ? (
                          <Box component="span" sx={numericStyle}>
                            {formatUtcTimestamp(item.disposedAtUtc)}
                          </Box>
                        ) : (
                          "—"
                        )
                    },
                    {
                      key: "removedReason",
                      label: t("disposal.removedReason"),
                      sortable: true,
                      render: (item) => (item.removedReason ? <Ellipsis value={item.removedReason} /> : "—")
                    }
                  ]}
                  rowActions={
                    canManage && detail.summary.status === "Draft"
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

                {canApprove && detail.summary.status === "Requested" && !isSelfApprover && markedRemovalIds.length > 0 && (
                  <Stack spacing={1.5}>
                    {markedRemovalIds.map((sampleId) => {
                      const item = detail.items.find((i) => i.retainedSampleId === sampleId);
                      return (
                        <TextField
                          key={sampleId}
                          required
                          label={t("disposal.removalReasonFor", { number: item?.number ?? sampleId })}
                          value={removalReasons[sampleId] ?? ""}
                          onChange={(e) =>
                            setRemovalReasons((prev) => ({ ...prev, [sampleId]: e.target.value }))
                          }
                        />
                      );
                    })}
                  </Stack>
                )}

                {canManage && detail.summary.status === "Draft" && detail.items.length > 0 && (
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
                    <TextField
                      required
                      fullWidth
                      label={t("disposal.requestReason")}
                      value={signReason}
                      onChange={(e) => setSignReason(e.target.value)}
                    />
                    <Button
                      variant="contained"
                      disabled={!signReason.trim()}
                      onClick={() => setModal({ kind: "signRequest", reason: signReason.trim() })}
                      sx={{ whiteSpace: "nowrap" }}
                    >
                      {t("disposal.requestSignButton")}
                    </Button>
                  </Stack>
                )}

                {canApprove && detail.summary.status === "Requested" && !isSelfApprover && (
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
                    <TextField
                      required
                      fullWidth
                      label={t("disposal.approvalReason")}
                      value={signReason}
                      onChange={(e) => setSignReason(e.target.value)}
                    />
                    <Button
                      variant="contained"
                      disabled={!signReason.trim() || removalsMissingReason}
                      onClick={() =>
                        setModal({
                          kind: "signApprove",
                          reason: signReason.trim(),
                          removals: markedRemovalIds.map((id) => ({
                            retainedSampleId: id,
                            reason: (removalReasons[id] ?? "").trim()
                          }))
                        })
                      }
                      sx={{ whiteSpace: "nowrap" }}
                    >
                      {t("disposal.approveSignButton")}
                    </Button>
                  </Stack>
                )}

                <Box>
                  <Typography component="h4" variant="subtitle2" sx={{ mb: 1 }}>
                    {t("disposal.signaturesTitle")}
                  </Typography>
                  <DisposalSignatures detail={detail} />
                </Box>
              </Stack>
            </Paper>
          )}
        </Box>
      )}

      {modal?.kind === "create" && (
        <RetentionForm
          title={t("disposal.newRequest")}
          submitLabel={t("common:actions.save")}
          close={() => setModal(null)}
          disabled={!createSectionId}
          submit={async () => {
            const created = await retentionService.createDisposalRequest({
              sectionId: Number(createSectionId),
              retainedSampleIds: selectedDueIds.length > 0 ? selectedDueIds : null
            });
            setSelectedDueIds([]);
            setModal(null);
            openRequest(created.summary.id);
            dueRead.retry();
            requestsRead.retry();
          }}
        >
          <Choice
            label={t("fields.section")}
            value={createSectionId}
            onChange={setCreateSectionId}
            items={(sectionsRead.result?.data ?? []).map((s) => ({
              value: String(s.sectionId),
              label: s.sectionName
            }))}
          />
        </RetentionForm>
      )}

      {modal?.kind === "cancel" && detail && (
        <RetentionForm
          destructive
          title={t("disposal.cancelRequest")}
          submitLabel={t("disposal.cancelRequest")}
          close={() => setModal(null)}
          disabled={!cancelReason.trim()}
          submit={async () => {
            await retentionService.cancelDisposal(detail.summary.id, detail.summary.version, cancelReason.trim());
            setModal(null);
            refreshAll();
          }}
        >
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
        <RetentionForm
          destructive
          title={t("disposal.disposeAction")}
          submitLabel={t("disposal.disposeAction")}
          close={() => setModal(null)}
          disabled={!disposeMethod.trim() || (!resolvedDisposeScan && !disposePickId)}
          submit={async () => {
            await retentionService.disposeItem(detail.summary.id, detail.summary.version, {
              method: disposeMethod.trim(),
              scan: resolvedDisposeScan ? resolvedDisposeScan.raw : null,
              retainedSampleId: resolvedDisposeScan ? null : disposePickId ? Number(disposePickId) : null
            });
            setModal(null);
            refreshAll();
          }}
        >
          <Stack spacing={2}>
            <RetentionScanInput
              label={t("disposal.scanSample")}
              helperText={t("disposal.scanSampleHelp")}
              onResolveMatch={async (match, _signal, raw) => {
                if (match.entityType !== "RetainedSample") {
                  throw new Error(t("scan.expectedSample"));
                }
                const pendingItem = pendingDisposeItems.find((i) => i.retainedSampleId === match.id);
                if (!pendingItem) {
                  throw new Error(t("disposal.scanNotPending", { code: match.code }));
                }
                setResolvedDisposeScan({
                  id: match.id,
                  code: match.code,
                  displayName: match.displayName,
                  raw
                });
                setDisposePickId("");
              }}
            />
            {resolvedDisposeScan && (
              <Box sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1 }}>
                <Typography variant="body2" sx={{ ...idStyle, fontWeight: 700 }}>
                  {t("disposal.resolvedSample", {
                    code: resolvedDisposeScan.code,
                    name: resolvedDisposeScan.displayName
                  })}
                </Typography>
              </Box>
            )}
            <Choice
              optional
              label={t("disposal.pickSampleFallback")}
              value={disposePickId}
              onChange={(val) => {
                setDisposePickId(val);
                if (val) setResolvedDisposeScan(null);
              }}
              items={pendingDisposeItems.map((i) => ({
                value: String(i.retainedSampleId),
                label: i.number
              }))}
            />
            <TextField
              required
              label={t("disposal.method")}
              value={disposeMethod}
              onChange={(e) => setDisposeMethod(e.target.value)}
            />
          </Stack>
        </RetentionForm>
      )}

      {detail && (
        <SignatureDialog
          open={modal?.kind === "signRequest" || modal?.kind === "signApprove"}
          focusCancel={modal?.kind === "signApprove"}
          meaningStatement={
            modal?.kind === "signApprove"
              ? detail.signatureMeanings.DisposalApproved
              : detail.signatureMeanings.DisposalRequested
          }
          onCancel={() => setModal(null)}
          onConfirm={async (password) => {
            if (modal?.kind === "signRequest") {
              await retentionService.requestDisposal(detail.summary.id, detail.summary.version, {
                password,
                reason: modal.reason
              });
            } else if (modal?.kind === "signApprove") {
              await retentionService.approveDisposal(detail.summary.id, detail.summary.version, {
                password,
                reason: modal.reason,
                removals: modal.removals.length > 0 ? modal.removals : null
              });
              setMarkedRemovalIds([]);
              setRemovalReasons({});
            }
            setSignReason("");
            setModal(null);
            refreshAll();
          }}
        />
      )}

      <ConfirmationDialog
        open={Boolean(removeTarget)}
        destructive
        title={t("disposal.removeItem")}
        message={removeTarget ? t("disposal.removeItemConfirm", { number: removeTarget.number }) : ""}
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
            refreshAll();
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
