import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Stack, TextField, Typography } from "@mui/material";
import { FormDialog } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import type { LaboratorySection } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import type { RetainedSampleSummaryDto, RetentionScanMatchDto, StorageLocationDto } from "../../services/retentionService";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { serverMessage } from "../../utils/errorMessage";
import { RecordFacts } from "../stability/recordContext";
import { retainedFacts } from "./recordFacts";
import { Choice, idStyle, numericStyle, RetentionStatus } from "./RetentionFields";
import { RetentionScanInput } from "./RetentionScanInput";

export type CustodyMoveKind = "PutAway" | "TakenOut" | "Returned" | "Transferred";

const SAMPLE_PAGE_SIZE = 25;

export function ScanMoveDialog({
  open,
  initialSample = null,
  initialKind,
  onClose,
  onSuccess
}: {
  open: boolean;
  initialSample?: RetainedSampleSummaryDto | null;
  initialKind?: CustodyMoveKind;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation("retention");
  const [selectedSample, setSelectedSample] = useState<RetainedSampleSummaryDto | null>(initialSample);
  const [sampleOptions, setSampleOptions] = useState<RetainedSampleSummaryDto[]>([]);
  const [sampleSearch, setSampleSearch] = useState("");
  const [samplePage, setSamplePage] = useState(1);
  const [sampleTotalCount, setSampleTotalCount] = useState(0);
  const [locations, setLocations] = useState<StorageLocationDto[]>([]);
  const [sections, setSections] = useState<LaboratorySection[]>([]);
  const [failedLists, setFailedLists] = useState<string[]>([]);
  const [kind, setKind] = useState<CustodyMoveKind>(
    initialKind ?? (initialSample?.status === "Out" ? "Returned" : "PutAway")
  );
  const [toSectionId, setToSectionId] = useState<string>("");
  const [toLocationId, setToLocationId] = useState<string>(
    initialSample?.locationId != null ? String(initialSample.locationId) : ""
  );
  const [toPosition, setToPosition] = useState<string>(initialSample?.position ?? "");
  const [reason, setReason] = useState("");
  const [scanWarning, setScanWarning] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [destinationFocus, setDestinationFocus] = useState(0);
  // Every choice made by hand drops a scan answer still on its way, so it cannot replace that choice.
  const [picks, setPicks] = useState(0);
  const picked = () => setPicks((count) => count + 1);
  const sampleScanRef = useRef<HTMLInputElement | null>(null);
  const destinationScanRef = useRef<HTMLInputElement | null>(null);

  // Only what was typed or chosen counts: the values the window opened with do not.
  const openingKind = initialKind ?? (initialSample?.status === "Out" ? "Returned" : "PutAway");
  const dirty =
    (selectedSample?.id ?? null) !== (initialSample?.id ?? null) ||
    sampleSearch !== "" ||
    reason !== "" ||
    toSectionId !== "" ||
    kind !== openingKind ||
    toLocationId !== (initialSample?.locationId != null ? String(initialSample.locationId) : "") ||
    toPosition !== (initialSample?.position ?? "");
  const guard = useDiscardGuard(dirty, onClose);

  useEffect(() => {
    if (!open) return;
    setSelectedSample(initialSample);
    setSampleSearch("");
    setSamplePage(1);
    setSampleTotalCount(0);
    setKind(initialKind ?? (initialSample?.status === "Out" ? "Returned" : "PutAway"));
    setToSectionId("");
    setToLocationId(initialSample?.locationId != null ? String(initialSample.locationId) : "");
    setToPosition(initialSample?.position ?? "");
    setReason("");
    setScanWarning(null);
    setSubmitError(null);
    setFailedLists([]);
    setDestinationFocus(0);

    const controller = new AbortController();
    const recordFailedList = (name: string) => {
      setFailedLists((prev) => (prev.includes(name) ? prev : [...prev, name]));
    };

    retentionService
      .listLocations({ includeInactive: false }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setLocations(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLocations([]);
          recordFailedList(t("fields.location"));
        }
      });
    laboratorySectionService
      .getMySections(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setSections(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSections([]);
          recordFailedList(t("fields.section"));
        }
      });

    return () => controller.abort();
  }, [open, initialSample, initialKind, t]);

  useEffect(() => {
    if (!open || initialSample) return;
    const controller = new AbortController();
    const samplesLabel = t("register.title");
    retentionService
      .listSamples(
        { search: sampleSearch.trim() || undefined, page: samplePage, pageSize: SAMPLE_PAGE_SIZE },
        controller.signal
      )
      .then((page) => {
        if (!controller.signal.aborted) {
          setSampleOptions(page.items);
          setSampleTotalCount(page.totalCount);
          setFailedLists((prev) => prev.filter((item) => item !== samplesLabel));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSampleOptions([]);
          setSampleTotalCount(0);
          setFailedLists((prev) => (prev.includes(samplesLabel) ? prev : [...prev, samplesLabel]));
        }
      });
    return () => controller.abort();
  }, [open, initialSample, sampleSearch, samplePage, t]);

  const needsDestination = kind === "PutAway" || kind === "Returned" || kind === "Transferred";
  const targetSectionId =
    kind === "Transferred"
      ? toSectionId
        ? Number(toSectionId)
        : null
      : (selectedSample?.sectionId ?? null);

  const filteredLocations = useMemo(
    () =>
      locations.filter(
        (l) => l.isActive && (targetSectionId === null || l.sectionId === targetSectionId)
      ),
    [locations, targetSectionId]
  );

  const selectedLocation = useMemo(
    () => locations.find((l) => String(l.id) === toLocationId) ?? null,
    [locations, toLocationId]
  );

  const isLocked =
    selectedSample?.status === "DisposalRequested" || selectedSample?.status === "Disposed";

  const totalSamplePages = Math.max(1, Math.ceil(sampleTotalCount / SAMPLE_PAGE_SIZE));

  function clearDestinationState() {
    setToSectionId("");
    setToLocationId("");
    setToPosition("");
    setSubmitError(null);
  }

  function applySelectedSample(next: RetainedSampleSummaryDto | null) {
    setSelectedSample(next);
    setScanWarning(null);
    clearDestinationState();
    if (next) {
      setKind(next.status === "Out" ? "Returned" : "PutAway");
    } else {
      setKind(openingKind);
    }
  }

  async function handleSampleScan(match: RetentionScanMatchDto, signal: AbortSignal) {
    setScanWarning(null);
    if (match.entityType !== "RetainedSample") {
      throw new Error(t("scan.expectedSample"));
    }
    const detail = await retentionService.getSample(match.id, signal);
    if (signal.aborted) return;
    applySelectedSample(detail.summary);
    setDestinationFocus((value) => value + 1);
    if (!match.usable && match.blockedReason) {
      setScanWarning(match.blockedReason);
    }
  }

  async function handleDestinationScan(match: RetentionScanMatchDto, signal: AbortSignal) {
    setScanWarning(null);
    if (match.entityType !== "StorageLocation") {
      throw new Error(t("scan.expectedLocation"));
    }
    if (!match.usable && match.blockedReason) {
      throw new Error(match.blockedReason);
    }
    const loc = locations.find((l) => l.id === match.id) ?? (await retentionService.getLocation(match.id, signal));
    if (signal.aborted) return;
    if (kind === "Transferred" && selectedSample && loc.sectionId === selectedSample.sectionId) {
      throw new Error(t("move.transferSameSection"));
    }
    if (!locations.some((l) => l.id === loc.id)) {
      setLocations((prev) => [...prev, loc]);
    }
    setToLocationId(String(loc.id));
    setToPosition("");
    setSubmitError(null);
    if (kind === "Transferred") {
      setToSectionId(String(loc.sectionId));
    }
  }

  async function handleSubmit() {
    if (!selectedSample) return;
    setSubmitting(true);
    setSubmitError(null);
    const payload = {
      toLocationId: needsDestination && toLocationId ? Number(toLocationId) : null,
      toPosition: needsDestination && selectedLocation?.gridRows ? toPosition.trim() || null : null,
      toSectionId: kind === "Transferred" && toSectionId ? Number(toSectionId) : null,
      reason: reason.trim() || null
    };
    try {
      if (kind === "PutAway") {
        await retentionService.putAway(selectedSample.id, selectedSample.version, payload);
      } else if (kind === "TakenOut") {
        await retentionService.takeOut(selectedSample.id, selectedSample.version, payload);
      } else if (kind === "Returned") {
        await retentionService.returnSample(selectedSample.id, selectedSample.version, payload);
      } else {
        await retentionService.transfer(selectedSample.id, selectedSample.version, payload);
      }
      onSuccess();
    } catch (e) {
      setSubmitError(serverMessage(e) ?? t("saveError"));
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit =
    Boolean(selectedSample) &&
    !isLocked &&
    (kind !== "Transferred" || Boolean(toSectionId)) &&
    (!needsDestination || kind === "Returned" || Boolean(toLocationId));

  const samplePickerItems = useMemo(() => {
    const base = sampleOptions.map((s) => ({
      value: String(s.id),
      label: `${s.number} · ${s.itemName ?? s.sampleReferenceNumber}`
    }));
    if (selectedSample && !sampleOptions.some((s) => s.id === selectedSample.id)) {
      base.unshift({
        value: String(selectedSample.id),
        label: `${selectedSample.number} · ${selectedSample.itemName ?? selectedSample.sampleReferenceNumber}`
      });
    }
    return base;
  }, [sampleOptions, selectedSample]);

  return (
    <>
    <FormDialog
      open={open}
      title={selectedSample ? t("move.titleNamed", { number: selectedSample.number }) : t("move.title")}
      onClose={guard.requestClose}
      onSubmit={handleSubmit}
      submitLabel={t("move.submit")}
      initialFocusRef={!initialSample ? sampleScanRef : needsDestination ? destinationScanRef : undefined}
      submitting={submitting}
      submitDisabled={!canSubmit}
      error={submitError}
      maxWidth="sm"
    >
      <Stack spacing={2}>
        {failedLists.length > 0 && (
          <Alert severity="warning" role="alert">
            {t("move.fallbackLoadError", { lists: failedLists.join(", ") })}
          </Alert>
        )}

        {!initialSample && (
          <>
            <RetentionScanInput
              label={t("scan.sampleLabel")}
              autoFocus
              inputRef={sampleScanRef}
              resetKey={picks}
              helperText={t("scan.sampleHelp")}
              onResolveMatch={handleSampleScan}
            />
            <TextField
              size="small"
              label={t("move.searchSampleFallback")}
              value={sampleSearch}
              onChange={(e) => {
                setSampleSearch(e.target.value);
                setSamplePage(1);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
            />
            <Choice
              optional
              label={t("move.pickSampleFallback")}
              value={selectedSample ? String(selectedSample.id) : ""}
              onChange={(val) => {
                const found = sampleOptions.find((s) => String(s.id) === val) ?? null;
                picked();
                applySelectedSample(found);
              }}
              items={samplePickerItems}
            />
            {(sampleTotalCount > SAMPLE_PAGE_SIZE || samplePage > 1) && (
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between" }}>
                <Typography variant="caption" color="text.secondary" sx={numericStyle}>
                  {t("move.samplePageStatus", {
                    page: samplePage,
                    totalPages: totalSamplePages,
                    total: sampleTotalCount
                  })}
                </Typography>
                <Stack direction="row" spacing={1}>
                  <Button
                    type="button"
                    size="small"
                    variant="outlined"
                    disabled={samplePage <= 1}
                    onClick={() => setSamplePage((p) => Math.max(1, p - 1))}
                  >
                    {t("move.previousPage")}
                  </Button>
                  <Button
                    type="button"
                    size="small"
                    variant="outlined"
                    disabled={samplePage >= totalSamplePages}
                    onClick={() => setSamplePage((p) => p + 1)}
                  >
                    {t("move.nextPage")}
                  </Button>
                </Stack>
              </Stack>
            )}
          </>
        )}

        {selectedSample && (
          <Stack spacing={1} sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 1, alignItems: "flex-start" }}>
            <RetentionStatus value={selectedSample.status} />
            <RecordFacts facts={retainedFacts(t, selectedSample)} />
          </Stack>
        )}

        {scanWarning && <Alert severity="warning">{scanWarning}</Alert>}
        {isLocked && <Alert severity="warning">{t("gates.disposalLocked")}</Alert>}

        <Choice
          label={t("move.kind")}
          value={kind}
          onChange={(val) => {
            if (val === "PutAway" || val === "TakenOut" || val === "Returned" || val === "Transferred") {
              picked();
              setKind(val);
              clearDestinationState();
            }
          }}
          items={[
            { value: "PutAway", label: t("move.kinds.PutAway") },
            { value: "TakenOut", label: t("move.kinds.TakenOut") },
            { value: "Returned", label: t("move.kinds.Returned") },
            { value: "Transferred", label: t("move.kinds.Transferred") }
          ]}
        />

        {kind === "Transferred" && (
          <Choice
            label={t("move.destinationSection")}
            value={toSectionId}
            onChange={(val) => {
              picked();
              setToSectionId(val);
              setToLocationId("");
              setToPosition("");
              setSubmitError(null);
            }}
            items={sections
              .filter((s) => !selectedSample || s.sectionId !== selectedSample.sectionId)
              .map((s) => ({ value: String(s.sectionId), label: s.sectionName }))}
          />
        )}

        {needsDestination && (
          <>
            <RetentionScanInput
              label={t("scan.destinationLabel")}
              autoFocus={Boolean(initialSample)}
              inputRef={destinationScanRef}
              focusToken={destinationFocus}
              helperText={t("scan.destinationHelp")}
              resetKey={`${selectedSample?.id ?? "none"}-${kind}-${picks}`}
              onResolveMatch={handleDestinationScan}
            />
            <Choice
              optional={kind === "Returned"}
              label={t("move.pickLocationFallback")}
              value={toLocationId}
              onChange={(val) => {
                picked();
                setToLocationId(val);
                setToPosition("");
                setSubmitError(null);
              }}
              items={filteredLocations.map((l) => ({
                value: String(l.id),
                label: `${l.code} · ${l.name} (${t(`locations.levels.${l.level}`)})`
              }))}
            />
            {selectedLocation?.gridRows && selectedLocation.gridColumns && (
              <TextField
                required
                label={t("move.position")}
                value={toPosition}
                onChange={(e) => setToPosition(e.target.value)}
                helperText={t("move.positionHelp", {
                  rows: selectedLocation.gridRows,
                  cols: selectedLocation.gridColumns
                })}
                slotProps={{ input: { sx: idStyle } }}
              />
            )}
          </>
        )}

        <TextField
          multiline
          rows={2}
          label={t("fields.reasonOptional")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Stack>
    </FormDialog>
    {guard.confirmation}
    </>
  );
}
