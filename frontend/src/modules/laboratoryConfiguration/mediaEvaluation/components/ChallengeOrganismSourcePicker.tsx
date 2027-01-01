import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, MenuItem, Select, Stack, TextField, Typography } from "@mui/material";
import axios from "axios";
import { MediaEvaluationService } from "../services/MediaEvaluationService";
import { ifMatch } from "../../../../services/apiClient";
import { ScanField } from "../../../../components/labels/ScanField";
import { serverMessage } from "../../../../utils/errorMessage";
import type { MediaEvaluationChallenge, ThawedVialOption } from "../types/mediaEvaluationTypes";
import type { CryovialItem } from "../../cryovials/types/cryovialTypes";
import type { MaterialItem } from "../../../inventory/materials/types/materialTypes";
import { formatDateTimeWithTimeZone } from "../../../../utils/formatDate";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../../i18n";
import { useReportDialogWrite } from "../../../../components/DialogBusyContext";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";

interface Props {
  challenge: MediaEvaluationChallenge;
  // Approved, unexpired batches of this challenge's organism - the ones a
  // new vial can be thawed from.
  batches: CryovialItem[];
  // Lyophilized disks of this organism, offered alongside thawed vials.
  disks?: MaterialItem[];
  // A list that failed to load is not an empty list: the picker then says so and offers Retry.
  batchesFailed?: boolean;
  disksFailed?: boolean;
  // A list that has not answered yet is not an empty list either.
  batchesPending?: boolean;
  disksPending?: boolean;
  // Lyophilized disks are inventory stock: without the permission they are not listed.
  canReadDisks?: boolean;
  onRetryLists?: () => void;
  // Told while an assignment or a thaw is being saved, so the page can hold the user.
  onBusyChange?: (busy: boolean) => void;
  // Bumped by the parent after any source is assigned, so every challenge
  // re-reads the thawed vials (a vial thawed for one challenge is then
  // offered to all the others).
  refreshKey: number;
  canManageCryovials?: boolean;
  onAssigned: (text: string) => void | Promise<void>;
  onError: (text: string) => void;
  onConflict?: () => void | Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

const dt = (v: string) => formatDateTimeWithTimeZone(v);

// Step 1 of a media evaluation challenge: the organism source. A cryovial
// source is always a specific thawed vial, so every result traces back to
// the vial used. One thawed vial can serve any media that needs the
// organism for 24 hours after thawing; when none is available the
// analyst thaws one here.
export function ChallengeOrganismSourcePicker({ challenge, batches, disks = [], refreshKey, canManageCryovials = true, batchesFailed = false, disksFailed = false, batchesPending = false, disksPending = false, canReadDisks = true, onRetryLists, onBusyChange, onAssigned, onError, onConflict, onDirtyChange }: Props) {
  const { t } = useTranslation("labConfig");
  const [thawedVials, setThawedVials] = useState<ThawedVialOption[] | null>(null);
  const [thawedFailed, setThawedFailed] = useState<string | null>(null);
  const [thawedRetry, setThawedRetry] = useState(0);
  const [selection, setSelection] = useState("");
  const [thawOpen, setThawOpen] = useState(false);
  const [thawBatchId, setThawBatchId] = useState<number | "">("");
  const [thawNotes, setThawNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useReportDialogWrite(busy);
  const inFlightRef = useRef(false);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const reportedBusyRef = useRef(false);

  useEffect(() => {
    if (reportedBusyRef.current === busy) return;
    reportedBusyRef.current = busy;
    onBusyChangeRef.current?.(busy);
  }, [busy]);

  useEffect(
    () => () => {
      if (reportedBusyRef.current) onBusyChangeRef.current?.(false);
      reportedBusyRef.current = false;
    },
    []
  );

  const assigned = !!challenge.cryovial || !!challenge.lyophilizedDisk;
  const isDirty = Boolean(selection || thawBatchId !== "" || thawNotes.trim());

  // The parent may pass a new callback on every render, so it is kept in a ref and told only when the value
  // changes. Depending on the callback itself re-renders the page without end once there are two pickers.
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const reportedDirtyRef = useRef(false);
  const dirty = !assigned && isDirty;

  useEffect(() => {
    if (reportedDirtyRef.current === dirty) return;
    reportedDirtyRef.current = dirty;
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  useEffect(
    () => () => {
      if (reportedDirtyRef.current) onDirtyChangeRef.current?.(false);
      reportedDirtyRef.current = false;
    },
    []
  );

  useEffect(() => {
    if (assigned) return;
    const controller = new AbortController();
    MediaEvaluationService.getThawedVials(challenge.id, controller.signal)
      .then((vials) => {
        if (controller.signal.aborted) return;
        setThawedVials(vials);
        setThawedFailed(null);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        // Vials already on screen stay; a list that never loaded stays unknown, never "none".
        setThawedFailed(serverMessage(e) ?? t("mediaEvaluation.sourcePicker.errors.loadThawed"));
      });
    return () => controller.abort();
  }, [challenge.id, assigned, refreshKey, thawedRetry, t]);

  if (challenge.cryovial) {
    return (
      <Typography variant="body2" sx={{ mb: 1 }}>
        <Trans
          i18nKey="mediaEvaluation.sourcePicker.cryovialLabel"
          ns="labConfig"
          values={{ code: challenge.cryovial.code }}
          components={{ bold: <strong /> }}
        />
        {challenge.thawEvent
          ? <Trans
              i18nKey="mediaEvaluation.sourcePicker.vialThawed"
              ns="labConfig"
              values={{ dateTime: dt(challenge.thawEvent.thawedAt) }}
              components={{ bold: <strong /> }}
            />
          : t("mediaEvaluation.sourcePicker.vialNotRecorded")}
      </Typography>
    );
  }
  if (challenge.lyophilizedDisk) {
    return (
      <Typography variant="body2" sx={{ mb: 1 }}>
        <Trans
          i18nKey="mediaEvaluation.sourcePicker.diskSource"
          ns="labConfig"
          values={{ name: challenge.lyophilizedDisk.materialName, batch: challenge.lyophilizedDisk.batchNumber }}
          components={{ bold: <strong /> }}
        />
      </Typography>
    );
  }

  const thawableBatches = batches.filter((b) => b.vialsRemaining > 0);
  const noThawedVials = thawedVials !== null && thawedVials.length === 0;
  // Never opened by itself while a list is missing or still loading. The button below opens it in any case.
  const showThawForm = thawOpen || (noThawedVials && !thawedFailed && !disksFailed && !disksPending && disks.length === 0);
  // A batch chosen earlier and no longer offered (destroyed, expired, used up, no longer approved) is not sent.
  const chosenBatch = thawableBatches.some((b) => b.id === thawBatchId) ? thawBatchId : "";
  const batchWithdrawn = thawBatchId !== "" && chosenBatch === "" && !batchesPending;
  const organism = challenge.organism?.scientificName ?? t("mediaEvaluation.sourcePicker.thisOrganism");

  // value is "thaw:<thawEventId>" or "disk:<materialId>".
  // A choice that is no longer offered (the disk expired or ran out, the vial is gone) is not assigned.
  const offered =
    selection.startsWith("disk:") ? disks.some((d) => `disk:${d.id}` === selection)
    : (thawedVials ?? []).some((v) => `thaw:${v.thawEventId}` === selection);
  const chosen = offered ? selection : "";

  const assign = async () => {
    if (!chosen || inFlightRef.current || busy) return;
    inFlightRef.current = true;
    setBusy(true);
    const config = challenge.version != null ? ifMatch(challenge.version) : undefined;
    try {
      if (selection.startsWith("thaw:")) {
        if (config) await MediaEvaluationService.selectThawedVial(challenge.id, Number(selection.slice(5)), config);
        else await MediaEvaluationService.selectThawedVial(challenge.id, Number(selection.slice(5)));
        await onAssigned(t("mediaEvaluation.sourcePicker.messages.thawedAssigned"));
      } else if (selection.startsWith("disk:")) {
        if (config) await MediaEvaluationService.selectLyophilizedDisk(challenge.id, Number(selection.slice(5)), config);
        else await MediaEvaluationService.selectLyophilizedDisk(challenge.id, Number(selection.slice(5)));
        await onAssigned(t("mediaEvaluation.sourcePicker.messages.diskAssigned"));
      }
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 409 && onConflict) {
        await onConflict();
      } else {
        onError(serverMessage(e) ?? t("mediaEvaluation.sourcePicker.errors.assign"));
      }
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const thawAndUse = async () => {
    if (chosenBatch === "" || inFlightRef.current || busy) return;
    inFlightRef.current = true;
    setBusy(true);
    const config = challenge.version != null ? ifMatch(challenge.version) : undefined;
    try {
      if (config) await MediaEvaluationService.thawAndSelectVial(challenge.id, Number(chosenBatch), thawNotes.trim(), config);
      else await MediaEvaluationService.thawAndSelectVial(challenge.id, Number(chosenBatch), thawNotes.trim());
      setThawOpen(false);
      setThawBatchId("");
      setThawNotes("");
      await onAssigned(t("mediaEvaluation.sourcePicker.messages.thawedAndAssigned"));
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 409 && onConflict) {
        await onConflict();
      } else {
        onError(serverMessage(e) ?? t("mediaEvaluation.sourcePicker.errors.thaw"));
      }
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Box sx={{ mb: 1.5, p: 1.5, bgcolor: "background.default", borderRadius: 1.5, border: "1px solid", borderColor: "divider" }}>
      <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", mb: 0.5 }}>
        {t("mediaEvaluation.sourcePicker.heading")}
      </Typography>

      {thawedFailed && (
        <Box sx={{ mb: 1 }}>
          <LoadErrorAlert message={thawedFailed} onRetry={() => setThawedRetry((n) => n + 1)} />
        </Box>
      )}

      {disksFailed && (
        <Box sx={{ mb: 1 }}>
          <LoadErrorAlert message={t("mediaEvaluation.sourcePicker.disksLoadFailed")} onRetry={onRetryLists} />
        </Box>
      )}

      {noThawedVials && !thawedFailed && (
        <Alert severity="info" sx={{ mb: 1 }}>
          {t("mediaEvaluation.sourcePicker.noThawedVials", { organism })}
          {thawableBatches.length > 0 ? t("mediaEvaluation.sourcePicker.thawBelowHint") : ""}
        </Alert>
      )}

      {((thawedVials?.length ?? 0) > 0 || disks.length > 0) && (
        <Stack spacing={1}>
          {disks.length > 0 && (
            <ScanField
              label={t("mediaEvaluation.sourcePicker.scanDiskLabel")}
              expectedType="MaterialStockLot"
              offeredIds={disks.map((d) => d.id)}
              onSelect={(id) => setSelection(`disk:${id}`)}
              disabled={busy}
            />
          )}
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
            <Select
              size="small"
              displayEmpty
              value={chosen}
              onChange={(e) => setSelection(e.target.value)}
              sx={{ minWidth: 320, maxWidth: "100%" }}
              inputProps={{ "aria-label": t("mediaEvaluation.sourcePicker.selectAriaLabel") }}
            >
              <MenuItem value="">
                <em>{t("mediaEvaluation.sourcePicker.selectPlaceholder")}</em>
              </MenuItem>
              {(thawedVials ?? []).map((v) => (
                <MenuItem key={`thaw:${v.thawEventId}`} value={`thaw:${v.thawEventId}`}>
                  {t("mediaEvaluation.sourcePicker.thawedOption", { code: v.cryovialCode, dateTime: dt(v.thawedAt), by: v.thawedByName })}
                  {v.usedInMediaLots.length > 0 ? t("mediaEvaluation.sourcePicker.usedInSuffix", { lots: v.usedInMediaLots.join(", ") }) : ""}
                </MenuItem>
              ))}
              {disks.map((d) => (
                <MenuItem key={`disk:${d.id}`} value={`disk:${d.id}`}>
                  {t("mediaEvaluation.sourcePicker.diskOption", { name: d.materialName, batch: d.batchNumber, left: d.quantityRemaining })}
                </MenuItem>
              ))}
            </Select>
            <Button size="small" variant="contained" disabled={!chosen || busy} onClick={assign}>
              {t("mediaEvaluation.sourcePicker.assign")}
            </Button>
          </Stack>
        </Stack>
      )}

      {!canReadDisks && (
        <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 0.5 }}>
          {t("mediaEvaluation.sourcePicker.disksNotPermitted")}
        </Typography>
      )}

      {!showThawForm && thawableBatches.length > 0 && (
        <Button size="small" variant="text" onClick={() => setThawOpen(true)} sx={{ mt: 0.5, minHeight: { xs: 44, sm: 30 } }}>
          {t("mediaEvaluation.sourcePicker.thawNewVial")}
        </Button>
      )}

      {showThawForm && (
        !canManageCryovials ? (
          <Alert severity="info" sx={{ mt: 1 }}>
            {t("mediaEvaluation.sourcePicker.noCryovialPermission")}
          </Alert>
        ) : batchesFailed ? (
          <Box sx={{ mt: 1 }}>
            <LoadErrorAlert message={t("mediaEvaluation.sourcePicker.batchesLoadFailed")} onRetry={onRetryLists} />
          </Box>
        ) : batchesPending ? (
          <Typography role="status" sx={{ fontSize: 12.5, color: "text.secondary", mt: 1 }}>
            {t("mediaEvaluation.sourcePicker.batchesLoading")}
          </Typography>
        ) : thawableBatches.length === 0 ? (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {batchWithdrawn ? `${t("mediaEvaluation.sourcePicker.batchNotOffered")} ` : ""}
            {t("mediaEvaluation.sourcePicker.noThawableBatches", { organism })}
          </Alert>
        ) : (
          <Box sx={{ mt: 1 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", mb: 0.5 }}>
              {t("mediaEvaluation.sourcePicker.thawHeading")}
            </Typography>
            <Stack spacing={1}>
              {batchWithdrawn && <Alert severity="warning">{t("mediaEvaluation.sourcePicker.batchNotOffered")}</Alert>}
              <ScanField
                label={t("mediaEvaluation.sourcePicker.scanBatchLabel")}
                expectedType="Cryovial"
                offeredIds={thawableBatches.map((b) => b.id)}
                onSelect={(id) => setThawBatchId(id)}
                disabled={busy}
              />
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
                <Select
                  size="small"
                  displayEmpty
                  value={chosenBatch}
                  onChange={(e) => setThawBatchId(e.target.value)}
                  sx={{ minWidth: 260, maxWidth: "100%" }}
                  inputProps={{ "aria-label": t("mediaEvaluation.sourcePicker.batchAriaLabel") }}
                >
                  <MenuItem value="">
                    <em>{t("mediaEvaluation.sourcePicker.batchPlaceholder")}</em>
                  </MenuItem>
                  {thawableBatches.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {t("mediaEvaluation.sourcePicker.batchOption", { code: b.code, remaining: b.vialsRemaining, total: b.numberOfVialsPrepared })}
                    </MenuItem>
                  ))}
                </Select>
                <TextField
                  size="small"
                  label={t("mediaEvaluation.sourcePicker.notesLabel")}
                  value={thawNotes}
                  onChange={(e) => setThawNotes(e.target.value)}
                  sx={{ minWidth: 200 }}
                />
                <Button size="small" variant="contained" disabled={chosenBatch === "" || busy} onClick={thawAndUse}>
                  {t("mediaEvaluation.sourcePicker.thawAndUse")}
                </Button>
                {thawOpen && (
                  <Button size="small" variant="text" onClick={() => setThawOpen(false)}>
                    {t("mediaEvaluation.sourcePicker.cancel")}
                  </Button>
                )}
              </Stack>
            </Stack>
          </Box>
        )
      )}
    </Box>
  );
}
