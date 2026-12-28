import { useRef, useState } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { isAxiosError } from "axios";
import { FormDialog } from "../../components/lab/FormDialog";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { retentionService } from "../../services/retentionService";
import type { DisposalItemDto, DisposalRequestDetailDto } from "../../services/retentionService";
import { serverMessage } from "../../utils/errorMessage";
import { RecordFacts } from "../stability/recordContext";
import { retainedFacts } from "./recordFacts";
import { Choice, idStyle } from "./RetentionFields";
import { RetentionScanInput } from "./RetentionScanInput";

export const pendingItems = (items: DisposalItemDto[]) =>
  items.filter((item) => item.removedReason === null && item.disposedAtUtc === null);

/**
 * One sample is scanned or picked and confirmed at a time. The window stays open for the next one, keeps the typed
 * method and sends the version of the server's last answer.
 */
export function DisposeDialog({
  detail,
  onRecorded,
  onReload,
  onClose
}: {
  detail: DisposalRequestDetailDto;
  onRecorded: (next: DisposalRequestDetailDto) => void;
  onReload: () => Promise<DisposalRequestDetailDto>;
  onClose: () => void;
}) {
  const { t } = useTranslation("retention");
  const [method, setMethod] = useState("");
  const [savedMethod, setSavedMethod] = useState("");
  const [resolved, setResolved] = useState<{ id: number; code: string; displayName: string; raw: string } | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState("");
  const [round, setRound] = useState(0);
  const [picks, setPicks] = useState(0);
  const scanRef = useRef<HTMLInputElement | null>(null);
  const guard = useDiscardGuard(resolved !== null || pick !== "" || method !== savedMethod, onClose);

  const pending = pendingItems(detail.items);
  const chosenId = resolved?.id ?? (pick ? Number(pick) : null);
  const chosen = pending.find((item) => item.retainedSampleId === chosenId);

  async function submit() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    setMessage("");
    try {
      const next = await retentionService.disposeItem(detail.summary.id, detail.summary.version, {
        method: method.trim(),
        scan: resolved ? resolved.raw : null,
        retainedSampleId: resolved ? null : chosen.retainedSampleId
      });
      onRecorded(next);
      const left = pendingItems(next.items).length;
      if (left === 0 || next.summary.status !== "Approved") {
        onClose();
        return;
      }
      setSavedMethod(method);
      setResolved(null);
      setPick("");
      setMessage(t("disposal.recorded", { number: chosen.number, count: left }));
      setRound((value) => value + 1);
    } catch (e) {
      setError(serverMessage(e) ?? t("saveError"));
      setConflict(isAxiosError(e) && e.response?.status === 409);
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    setBusy(true);
    try {
      const fresh = await onReload();
      const stillPending = pendingItems(fresh.items);
      if (fresh.summary.status !== "Approved" || stillPending.length === 0) {
        onClose();
        return;
      }
      // Someone else may have disposed or removed the chosen sample meanwhile.
      if (!stillPending.some((item) => item.retainedSampleId === chosenId)) {
        setResolved(null);
        setPick("");
      }
      setRound((value) => value + 1);
      setError(null);
      setConflict(false);
    } catch (e) {
      setError(serverMessage(e) ?? t("loadError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <FormDialog
        open
        destructive
        initialFocusRef={scanRef}
        title={t("disposal.disposeSampleTitle", { number: detail.summary.number })}
        submitLabel={t("disposal.disposeSample")}
        onClose={guard.requestClose}
        onSubmit={submit}
        submitting={busy}
        submitDisabled={conflict || !method.trim() || !chosen}
        error={error}
      >
        <Stack spacing={2}>
          <RecordFacts facts={[{ label: t("disposal.requestNumber"), value: detail.summary.number }]} />
          {conflict && (
            <Button variant="outlined" onClick={() => void reload()} disabled={busy} sx={{ alignSelf: "flex-start" }}>
              {t("disposal.reload")}
            </Button>
          )}
          <Box role="status">
            {message && <Alert severity="success" role="presentation">{message}</Alert>}
          </Box>
          <RetentionScanInput
            label={t("disposal.scanSample")}
            helperText={t("disposal.scanSampleHelp")}
            autoFocus
            inputRef={scanRef}
            focusToken={round}
            resetKey={`${round}-${picks}`}
            onResolveMatch={async (match, _signal, raw) => {
              if (match.entityType !== "RetainedSample") {
                throw new Error(t("scan.expectedSample"));
              }
              if (!pending.some((item) => item.retainedSampleId === match.id)) {
                throw new Error(t("disposal.scanNotPending", { code: match.code }));
              }
              setResolved({ id: match.id, code: match.code, displayName: match.displayName, raw });
              setPick("");
              setMessage("");
            }}
          />
          {resolved && (
            <Typography variant="body2" sx={{ ...idStyle, fontWeight: 700 }}>
              {t("disposal.resolvedSample", { code: resolved.code, name: resolved.displayName })}
            </Typography>
          )}
          <Choice
            optional
            label={t("disposal.pickSampleFallback")}
            value={pick}
            onChange={(value) => {
              setPick(value);
              setPicks((count) => count + 1);
              setMessage("");
              if (value) setResolved(null);
            }}
            items={pending.map((item) => ({ value: String(item.retainedSampleId), label: item.number }))}
          />
          {chosen && <RecordFacts facts={retainedFacts(t, chosen)} />}
          <TextField required label={t("disposal.method")} value={method} onChange={(e) => setMethod(e.target.value)} />
        </Stack>
      </FormDialog>
      {guard.confirmation}
    </>
  );
}
