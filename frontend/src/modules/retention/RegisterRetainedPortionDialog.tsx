import { useEffect, useMemo, useState } from "react";
import { Alert, Stack, TextField, Typography } from "@mui/material";
import { FormDialog } from "../../components/lab";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { retentionService } from "../../services/retentionService";
import type { RetentionSectionOptionDto, StorageLocationDto } from "../../services/retentionService";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { serverMessage } from "../../utils/errorMessage";
import { RETENTION_UNITS } from "../testingWorkspace/utils/moistureRetentionHelpers";
import type { SampleSectionSummaryDetail } from "../testingWorkspace/types/sampleSummaryTypes";
import { Choice, idStyle } from "./RetentionFields";

export function RegisterRetainedPortionDialog({
  open,
  sampleId,
  sampleRef,
  sections = [],
  onClose,
  onSuccess
}: {
  open: boolean;
  sampleId: number;
  sampleRef: string;
  sections?: SampleSectionSummaryDetail[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation("retention");
  const { permissions } = useAuth();
  const canViewRetention = permissions.includes(PERMISSIONS.RETENTION_VIEW);

  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState<string>("g");
  const [sectionId, setSectionId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [position, setPosition] = useState("");
  const [writableSections, setWritableSections] = useState<RetentionSectionOptionDto[]>([]);
  const [sectionsLoaded, setSectionsLoaded] = useState(false);
  const [sectionsLoadError, setSectionsLoadError] = useState<string | null>(null);
  const [locations, setLocations] = useState<StorageLocationDto[]>([]);
  const [locationsLoadError, setLocationsLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // The only section (filled in by the window itself) and the default unit are not entries.
  const guard = useDiscardGuard(
    quantity !== "" ||
      unit !== "g" ||
      locationId !== "" ||
      position !== "" ||
      sectionId !== (writableSections.length === 1 ? String(writableSections[0].id) : ""),
    onClose
  );

  useEffect(() => {
    if (!open) return;
    setQuantity("");
    setUnit("g");
    setSectionId("");
    setLocationId("");
    setPosition("");
    setWritableSections([]);
    setSectionsLoaded(false);
    setSectionsLoadError(null);
    setLocationsLoadError(null);
    setError(null);

    const controller = new AbortController();
    retentionService
      .getWritableSectionsForSample(sampleId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setWritableSections(data);
        setSectionsLoaded(true);
        if (data.length === 1) {
          setSectionId(String(data[0].id));
        }
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setWritableSections([]);
        setSectionsLoaded(true);
        setSectionsLoadError(serverMessage(e) ?? t("loadError"));
      });

    if (!canViewRetention) {
      setLocations([]);
    } else {
      retentionService
        .listLocations({ includeInactive: false }, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setLocations(data);
        })
        .catch((e) => {
          if (!controller.signal.aborted) {
            setLocations([]);
            setLocationsLoadError(serverMessage(e) ?? t("loadError"));
          }
        });
    }

    return () => controller.abort();
  }, [open, sampleId, canViewRetention, t]);

  const filteredLocations = useMemo(() => {
    const sid = sectionId ? Number(sectionId) : null;
    const allowedSectionIds = new Set(writableSections.map((s) => s.id));
    return locations.filter(
      (l) =>
        l.isActive &&
        (sid !== null ? l.sectionId === sid : allowedSectionIds.has(l.sectionId))
    );
  }, [locations, sectionId, writableSections]);

  const selectedLocation = useMemo(
    () => locations.find((l) => String(l.id) === locationId) ?? null,
    [locations, locationId]
  );

  // Always show the section selector when the server requires a choice (multiple writable sections,
  // or empty summary.sections where the server cannot infer a single sample section).
  const showSectionSelector =
    writableSections.length > 1 || (writableSections.length === 1 && sections.length === 0);

  const parsedQty = Number(quantity);
  const canSubmit =
    sectionsLoaded &&
    !sectionsLoadError &&
    writableSections.length > 0 &&
    Boolean(sectionId) &&
    quantity.trim() !== "" &&
    Number.isFinite(parsedQty) &&
    parsedQty > 0 &&
    Boolean(unit) &&
    (!selectedLocation?.gridRows || Boolean(position.trim()));

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    try {
      await retentionService.registerSample({
        sampleId,
        quantity: parsedQty,
        unit,
        locationId: locationId ? Number(locationId) : null,
        position: selectedLocation?.gridRows ? position.trim() || null : null,
        sectionId: sectionId ? Number(sectionId) : null
      });
      onSuccess();
    } catch (e) {
      setError(serverMessage(e) ?? t("saveError"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
    <FormDialog
      open={open}
      title={t("registerPortion.title")}
      onClose={guard.requestClose}
      onSubmit={handleSubmit}
      submitLabel={t("registerPortion.submit")}
      submitting={submitting}
      submitDisabled={!canSubmit}
      error={error ?? sectionsLoadError}
    >
      <Stack spacing={2}>
        <Typography variant="body2">
          <span style={idStyle}>{sampleRef}</span>
        </Typography>
        {sectionsLoaded && !sectionsLoadError && writableSections.length === 0 && (
          <Alert severity="warning" role="alert">
            {t("registerPortion.noWritableSections")}
          </Alert>
        )}
        {locationsLoadError && (
          <Alert severity="warning" role="alert">
            {locationsLoadError}
          </Alert>
        )}
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
          <TextField
            required
            fullWidth
            type="number"
            label={t("registerPortion.quantity")}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            slotProps={{ htmlInput: { step: "any", min: 0 } }}
          />
          <Choice
            label={t("registerPortion.unit")}
            value={unit}
            onChange={setUnit}
            items={RETENTION_UNITS.map((u) => ({ value: u, label: u }))}
          />
        </Stack>
        {showSectionSelector && (
          <Choice
            label={t("fields.section")}
            value={sectionId}
            onChange={(val) => {
              setSectionId(val);
              setLocationId("");
              setPosition("");
            }}
            items={writableSections.map((s) => ({
              value: String(s.id),
              label: s.name
            }))}
          />
        )}
        {canViewRetention && writableSections.length > 0 && (
          <Choice
            optional
            label={t("fields.location")}
            value={locationId}
            onChange={(val) => {
              setLocationId(val);
              setPosition("");
            }}
            items={filteredLocations.map((l) => ({
              value: String(l.id),
              label: `${l.code} · ${l.name}`
            }))}
          />
        )}
        {selectedLocation?.gridRows && selectedLocation.gridColumns && (
          <TextField
            required
            label={t("move.position")}
            value={position}
            onChange={(e) => setPosition(e.target.value)}
            helperText={t("move.positionHelp", {
              rows: selectedLocation.gridRows,
              cols: selectedLocation.gridColumns
            })}
            slotProps={{ input: { sx: idStyle } }}
          />
        )}
      </Stack>
    </FormDialog>
    {guard.confirmation}
    </>
  );
}
