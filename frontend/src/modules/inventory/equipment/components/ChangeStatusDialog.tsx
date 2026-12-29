import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, FormControl, FormControlLabel, FormLabel, Link, Radio, RadioGroup, Stack, TextField, Typography } from "@mui/material";
import { Link as RouterLink, useLocation, useNavigate } from "react-router-dom";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { Ltr } from "../../../../components/Ltr";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import type { EquipmentItem, EquipmentStatus } from "../types/equipmentTypes";
import { UseStatusBadge } from "./equipmentCells";

interface Props {
  open: boolean;
  equipment: EquipmentItem;
  // What is inside now ("12 media lots"); undefined = could not be read.
  inside: string[] | undefined;
  onClose: () => void;
  onSuccess: (updated: EquipmentItem) => void;
  // Reads the instrument again after the server says it changed; the typed reason is kept.
  onReload: () => void;
  // The instrument is being read again (or could not be): its version must not be signed against.
  reloading?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}

export function ChangeStatusDialog({ open, equipment, inside, onClose, onSuccess, onReload, reloading = false, onDirtyChange }: Props) {
  const { t } = useTranslation("inventory");
  const [newStatus, setNewStatus] = useState<EquipmentStatus | "">("");
  const [reason, setReason] = useState("");
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(open && signing ? "EquipmentStatusChanged" : null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const dirty = open && (newStatus !== "" || reason !== "");
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

  const close = () => {
    setNewStatus("");
    setReason("");
    setSigning(false);
    onClose();
  };
  const location = useLocation();
  const navigate = useNavigate();
  // Set while "Show what is inside" waits for the answer to the discard question.
  const showInsideRef = useRef(false);
  const guard = useDiscardGuard(dirty, () => {
    close();
    if (showInsideRef.current) navigate("?tab=use", { replace: true, state: location.state });
    showInsideRef.current = false;
  });
  const requestClose = () => {
    showInsideRef.current = false;
    guard.requestClose();
  };

  const overdue = equipment.isCalibrationOverdue;
  // The server refuses the same status again, except confirming "out of service" on an instrument the system took out.
  const options: { value: EquipmentStatus; label: string; hint: string | null; disabled?: boolean }[] = [];
  if (equipment.status !== "InService") {
    options.push({
      value: "InService",
      label: t("equipment.changeStatus.backInService"),
      hint: overdue
        ? equipment.calibrationDueDate
          ? t("equipment.changeStatus.notPossible", { date: formatLabCalendarDate(equipment.calibrationDueDate) })
          : t("equipment.changeStatus.notPossibleNoDate")
        : null,
      disabled: overdue
    });
  }
  if (equipment.status !== "OutOfService" || equipment.useStatus === "CalibrationOverdue") {
    options.push({
      value: "OutOfService",
      label: t("equipment.status.OutOfService"),
      hint: t(overdue ? "equipment.changeStatus.staysOut" : "equipment.changeStatus.canComeBack")
    });
  }
  if (equipment.status !== "Retired") {
    options.push({ value: "Retired", label: t("equipment.status.Retired"), hint: t("equipment.changeStatus.retiredHint") });
  }

  // A status the instrument, as read now, no longer offers is not chosen any more.
  const enabled = options.filter((option) => !option.disabled).map((option) => option.value).join(",");
  useEffect(() => {
    if (!reloading) setNewStatus((chosen) => (chosen !== "" && !enabled.split(",").includes(chosen) ? "" : chosen));
  }, [enabled, reloading]);

  const canContinue = newStatus !== "" && reason.trim() !== "" && !reloading;

  const sign = async (password: string) => {
    if (newStatus === "") return;
    const updated = await EquipmentInventoryService.changeStatus(
      equipment.id,
      { newStatus, reason: reason.trim(), password },
      equipment.version
    );
    setNewStatus("");
    setReason("");
    setSigning(false);
    onSuccess(updated);
  };

  return (
    <>
      <FloatingDialog
        open={open && !signing}
        onClose={requestClose}
        maxWidth="sm"
        initialFocusRef={cancelRef}
        title={t("equipment.changeStatus.title")}
        actions={
          <>
            <Button ref={cancelRef} color="inherit" onClick={requestClose}>{t("common.cancel")}</Button>
            <Button variant="contained" disabled={!canContinue} onClick={() => setSigning(true)}>
              {t("equipment.changeStatus.continueToSign")}
            </Button>
          </>
        }
      >
        <Stack spacing={2}>
          {reloading && <Typography role="status" variant="body2">{t("equipment.record.loading")}</Typography>}
          <Typography variant="body2">
            <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}><Ltr>{equipment.code}</Ltr></Box>{" "}
            <Box component="span" sx={{ color: "text.secondary" }}>{equipment.instrumentType}</Box>
          </Typography>
          <Typography variant="caption" color="text.secondary">{t("equipment.changeStatus.step")}</Typography>
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
            <Typography component="span" variant="body2" color="text.secondary">{t("equipment.changeStatus.now")}</Typography>
            <UseStatusBadge status={equipment.useStatus} />
          </Box>
          <FormControl component="fieldset" required>
            <FormLabel component="legend" id="equip-new-status">{t("equipment.changeStatus.newStatus")}</FormLabel>
            <RadioGroup aria-labelledby="equip-new-status" value={newStatus} onChange={(e) => setNewStatus(e.target.value as EquipmentStatus)}>
              {options.map((option) => (
                <Box key={option.value} sx={{ mb: 0.5 }}>
                  <FormControlLabel
                    value={option.value}
                    disabled={option.disabled}
                    control={<Radio slotProps={{ input: { "aria-describedby": option.hint ? `equip-status-hint-${option.value}` : undefined } }} />}
                    label={option.label}
                  />
                  {option.hint && (
                    <Typography
                      id={`equip-status-hint-${option.value}`}
                      variant="body2"
                      sx={(theme) => ({ marginInlineStart: 4, color: option.disabled ? theme.custom.status.detected.text : theme.palette.text.secondary })}
                    >
                      {option.disabled && <span aria-hidden="true">! </span>}
                      {option.hint}
                    </Typography>
                  )}
                </Box>
              ))}
            </RadioGroup>
          </FormControl>
          <TextField
            id="equip-status-reason"
            label={t("equipment.changeStatus.reason")}
            required
            multiline
            minRows={2}
            size="small"
            fullWidth
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {inside === undefined ? (
            <Alert severity="warning">{t("equipment.changeStatus.insideUnknown")}</Alert>
          ) : inside.length > 0 ? (
            <Alert severity="warning">
              {t("equipment.changeStatus.inside", { what: inside.join(", ") })}{" "}
              <Link
                component={RouterLink}
                to="?tab=use"
                replace
                state={location.state}
                color="inherit"
                onClick={(e) => {
                  if (!dirty) {
                    requestClose();
                    return;
                  }
                  e.preventDefault();
                  showInsideRef.current = true;
                  guard.requestClose();
                }}
              >
                {t("equipment.changeStatus.showInside")}
              </Link>
            </Alert>
          ) : null}
        </Stack>
      </FloatingDialog>

      <SignatureDialog
        open={open && signing}
        stepName={t("equipment.changeStatus.signStep")}
        confirmLabel={t("equipment.changeStatus.sign")}
        details={{
          facts: [
            { label: t("signature.equipment"), value: equipment.code },
            { label: t("equipment.changeStatus.currentStatus"), value: t(`equipment.useStatus.${equipment.useStatus}`) },
            ...(newStatus ? [{ label: t("equipment.changeStatus.newStatusFact"), value: t(`equipment.status.${newStatus}`) }] : [])
          ],
          reason: { label: t("equipment.changeStatus.reasonFact"), value: reason.trim() }
        }}
        meaningStatement={meaning.text ?? ""}
        blockedReason={reloading ? t("equipment.record.loading") : undefined}
        onReload={() => {
          setSigning(false);
          onReload();
        }}
        onCancel={() => setSigning(false)}
        onConfirm={sign}
      />
      {guard.confirmation}
    </>
  );
}
