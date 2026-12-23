import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  FormControl,
  FormHelperText,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography
} from "@mui/material";
import UsbIcon from "@mui/icons-material/Usb";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import RefreshIcon from "@mui/icons-material/Refresh";
import SensorsIcon from "@mui/icons-material/Sensors";
import EditNoteIcon from "@mui/icons-material/EditNote";
import BalanceIcon from "@mui/icons-material/Scale";
import { useTranslation } from "../../i18n";
import { useReportDialogWrite } from "../DialogBusyContext";
import { getErrorMessage } from "../../utils/errorMessage";
import {
  instrumentService,
  type CapturedValueInput,
  type InstrumentEquipmentOption,
  type InstrumentReadingDto
} from "../../services/instrumentService";
import {
  getReadCommandFromFormatJson,
  isWebSerialSupported,
  parseSerialConfigFromFormatJson,
  serialPort,
  type WebSerialPort
} from "../../services/serialPort";
import {
  convertExactUnitValue,
  filterConnectedEquipment,
  isBalanceNotCheckedError,
  type CapturedKind
} from "./instrumentHelpers";

export interface CapturedValueFieldProps {
  kind: CapturedKind;
  targetUnit: string;
  equipmentOptions: InstrumentEquipmentOption[];
  value: string;
  captureValue: CapturedValueInput | null;
  onChange: (value: string, captureInput: CapturedValueInput | null) => void;
  errorText?: string;
  label: string;
  disabled?: boolean;
  required?: boolean;
  helperText?: string;
  defaultEquipmentId?: number | null;
  compact?: boolean;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  placeholder?: string;
  onInputKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  inputRef?: React.Ref<HTMLInputElement>;
  inputDataAttributes?: Record<string, string | number | undefined>;
  disableBalanceCheckPrompt?: boolean;
  onBalanceCheckPassed?: () => void;
  renderUnconnected?: () => ReactNode;
}

interface InternalProps extends CapturedValueFieldProps {
  onOpenBalanceCheck?: (equipment: InstrumentEquipmentOption) => void;
}

export function CapturedValueFieldCore({
  kind,
  targetUnit,
  equipmentOptions,
  value,
  captureValue,
  onChange,
  errorText,
  label,
  disabled = false,
  required = false,
  helperText,
  defaultEquipmentId,
  compact = false,
  ariaLabel,
  ariaDescribedBy,
  placeholder,
  onInputKeyDown,
  inputRef,
  inputDataAttributes,
  disableBalanceCheckPrompt = false,
  onOpenBalanceCheck,
  renderUnconnected
}: InternalProps) {
  const { t } = useTranslation("instruments");
  const uid = useId();

  const connectedEquipment = useMemo(
    () => filterConnectedEquipment(equipmentOptions, kind),
    [equipmentOptions, kind]
  );
  const isConnectedField = connectedEquipment.length > 0;
  const webSerialSupported = isWebSerialSupported();

  const [selectedEquipState, setSelectedEquipState] = useState<number | "">("");
  const effectiveEquipmentId = useMemo<number | "">(() => {
    if (captureValue?.equipmentId && connectedEquipment.some((e) => e.id === captureValue.equipmentId)) {
      return captureValue.equipmentId;
    }
    if (selectedEquipState !== "" && connectedEquipment.some((e) => e.id === selectedEquipState)) {
      return selectedEquipState;
    }
    if (defaultEquipmentId && connectedEquipment.some((e) => e.id === defaultEquipmentId)) {
      return defaultEquipmentId;
    }
    if (connectedEquipment.length === 1) {
      return connectedEquipment[0].id;
    }
    return "";
  }, [captureValue?.equipmentId, selectedEquipState, defaultEquipmentId, connectedEquipment]);

  const selectedEquipment = useMemo(
    () => connectedEquipment.find((e) => e.id === effectiveEquipmentId) ?? null,
    [connectedEquipment, effectiveEquipmentId]
  );

  const [manualModeExpanded, setManualModeExpanded] = useState(false);
  const [recentReadings, setRecentReadings] = useState<InstrumentReadingDto[]>([]);
  const [loadingReadings, setLoadingReadings] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [portConnected, setPortConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [readingBusy, setReadingBusy] = useState(false);
  const [pendingFrames, setPendingFrames] = useState(0);
  useReportDialogWrite(pendingFrames > 0);

  const portRef = useRef<WebSerialPort | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const readCommandRef = useRef<string>("S\r\n");

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const targetUnitRef = useRef(targetUnit);
  targetUnitRef.current = targetUnit;

  const kindRef = useRef(kind);
  kindRef.current = kind;

  const disconnectPort = useCallback(async () => {
    const unsub = unsubscribeRef.current;
    unsubscribeRef.current = null;
    if (unsub) {
      unsub();
    }
    const port = portRef.current;
    portRef.current = null;
    setPortConnected(false);
    if (port) {
      try {
        await serialPort.close(port);
      } catch {
        // Ignore close errors if port was already closed.
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      void disconnectPort();
    };
  }, [disconnectPort]);

  const loadRecentReadings = useCallback(async (equipId: number, signal?: AbortSignal) => {
    setLoadingReadings(true);
    try {
      const list = await instrumentService.listRecentReadings(equipId, 20);
      if (!signal?.aborted) {
        setRecentReadings(Array.isArray(list) ? list : []);
      }
    } catch (err: unknown) {
      if (!signal?.aborted) {
        setRecentReadings([]);
        setCaptureError(getErrorMessage(err, t("captureField.errors.loadReadingsFailed")));
      }
    } finally {
      if (!signal?.aborted) {
        setLoadingReadings(false);
      }
    }
  }, [t]);

  useEffect(() => {
    if (!isConnectedField || !effectiveEquipmentId) {
      setRecentReadings([]);
      return;
    }
    const controller = new AbortController();
    void loadRecentReadings(Number(effectiveEquipmentId), controller.signal);
    return () => controller.abort();
  }, [isConnectedField, effectiveEquipmentId, loadRecentReadings]);

  const applyReading = useCallback((reading: InstrumentReadingDto, equipId: number) => {
    if (reading.parseStatus === "Unstable") {
      setCaptureError(t("captureField.errors.unstable"));
      return;
    }
    if (reading.parseStatus === "Unreadable") {
      setCaptureError(reading.errorDetail || t("captureField.errors.unreadable"));
      return;
    }
    if (reading.parseStatus === "Overload") {
      setCaptureError(t("captureField.errors.overload"));
      return;
    }
    if (reading.parseStatus === "Underload") {
      setCaptureError(t("captureField.errors.underload"));
      return;
    }
    if (reading.parseStatus === "DeviceError") {
      setCaptureError(t("captureField.errors.deviceError"));
      return;
    }
    if (reading.parseStatus !== "Ok" || reading.value == null) {
      setCaptureError(reading.errorDetail || t("captureField.errors.unreadable"));
      return;
    }

    const currentTargetUnit = targetUnitRef.current;
    const converted =
      kindRef.current === "Weight"
        ? convertExactUnitValue(reading.value, reading.unit, currentTargetUnit)
        : reading.value;

    setCaptureError(null);
    setManualModeExpanded(false);
    onChangeRef.current(String(converted), {
      value: converted,
      unit: currentTargetUnit,
      readingId: reading.id,
      equipmentId: equipId,
      manualReason: null
    });
  }, [t]);

  const handleIncomingFrame = useCallback(async (rawFrame: string, equipId: number) => {
    setReadingBusy(true);
    setPendingFrames((c) => c + 1);
    try {
      const reading = await instrumentService.submitFrame(equipId, { frameText: rawFrame });
      setRecentReadings((prev) => [reading, ...prev.filter((r) => r.id !== reading.id)].slice(0, 20));
      applyReading(reading, equipId);
    } catch (err: unknown) {
      setCaptureError(getErrorMessage(err, t("captureField.errors.submitFrameFailed")));
    } finally {
      setPendingFrames((c) => Math.max(0, c - 1));
      setReadingBusy(false);
    }
  }, [applyReading, t]);

  const handleConnect = async () => {
    if (!effectiveEquipmentId || disabled) return;
    const equipId = Number(effectiveEquipmentId);
    setConnecting(true);
    setCaptureError(null);
    try {
      await disconnectPort();
      const port = await serialPort.requestPort();

      let configJson: string | null | undefined = null;
      let parserKey: string | null | undefined = null;
      if (selectedEquipment?.instrumentFormatId) {
        try {
          const fmt = await instrumentService.getFormat(selectedEquipment.instrumentFormatId);
          configJson = fmt.latestVersion?.configJson;
          parserKey = fmt.latestVersion?.parserKey;
        } catch {
          // Fall back to default 9600-8N1 if format config cannot be loaded.
        }
      }

      const serialConfig = parseSerialConfigFromFormatJson(configJson);
      readCommandRef.current = getReadCommandFromFormatJson(configJson, parserKey);
      await serialPort.open(port, serialConfig);

      portRef.current = port;
      setPortConnected(true);
      unsubscribeRef.current = serialPort.onFrame(port, (rawFrame) => {
        void handleIncomingFrame(rawFrame, equipId);
      });
    } catch (err: unknown) {
      await disconnectPort();
      setCaptureError(getErrorMessage(err, t("captureField.errors.connectFailed")));
    } finally {
      setConnecting(false);
    }
  };

  const handleRead = async () => {
    if (!portRef.current || !portConnected || disabled) return;
    setReadingBusy(true);
    setCaptureError(null);
    try {
      const encoder = new TextEncoder();
      await serialPort.write(portRef.current, encoder.encode(readCommandRef.current));
    } catch (err: unknown) {
      setCaptureError(getErrorMessage(err, t("captureField.errors.readFailed")));
    } finally {
      setReadingBusy(false);
    }
  };

  // Unconnected field: clean numeric input preserving existing behavior.
  if (!isConnectedField) {
    if (renderUnconnected) {
      return <>{renderUnconnected()}</>;
    }
    return (
      <TextField
        size="small"
        type="number"
        fullWidth={!compact}
        label={label}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value, null)}
        onKeyDown={onInputKeyDown}
        inputRef={inputRef}
        disabled={disabled}
        required={required}
        error={Boolean(errorText)}
        helperText={errorText || helperText}
        slotProps={{
          htmlInput: {
            min: 0,
            step: "any",
            dir: "ltr",
            "aria-label": ariaLabel ?? label,
            "aria-describedby": ariaDescribedBy,
            ...inputDataAttributes,
            style: { fontVariantNumeric: "tabular-nums" }
          },
          input:
            targetUnit && targetUnit !== "pH"
              ? { endAdornment: <InputAdornment position="end">{targetUnit}</InputAdornment> }
              : undefined
        }}
      />
    );
  }

  const manualReason = captureValue?.manualReason ?? "";
  const isReadingSelected = captureValue?.readingId != null;
  const trimmedReason = manualReason.trim();
  const hasTypedValue = !isReadingSelected && value.trim() !== "";
  const showReasonInput = !isReadingSelected && (hasTypedValue || manualModeExpanded || trimmedReason.length > 0);
  const reasonInvalid =
    (hasTypedValue || trimmedReason.length > 0) &&
    (trimmedReason.length < 10 || trimmedReason.length > 1000);
  const missingEquipmentForTyped = hasTypedValue && !effectiveEquipmentId;

  const combinedError = errorText || captureError || undefined;
  const showBalanceCheckAction =
    !disableBalanceCheckPrompt &&
    kind === "Weight" &&
    Boolean(selectedEquipment) &&
    isBalanceNotCheckedError(combinedError);

  const selectedReadingObj = isReadingSelected
    ? recentReadings.find((r) => r.id === captureValue?.readingId) ?? null
    : null;

  const handleEquipmentSelect = (newEquipId: number | "") => {
    if (portConnected) {
      void disconnectPort();
    }
    setSelectedEquipState(newEquipId);
    setCaptureError(null);
    const parsed = value.trim() === "" ? null : Number(value);
    if (newEquipId === "") {
      onChange(
        value,
        value.trim() === "" && !trimmedReason
          ? null
          : {
              value: parsed != null && Number.isFinite(parsed) ? parsed : null,
              unit: targetUnit,
              readingId: null,
              equipmentId: null,
              manualReason: manualReason || null
            }
      );
      return;
    }

    onChange(value, {
      value: parsed != null && Number.isFinite(parsed) ? parsed : null,
      unit: targetUnit,
      readingId: null,
      equipmentId: Number(newEquipId),
      manualReason: manualReason || null
    });
  };

  const handleValueTextChange = (nextText: string) => {
    setCaptureError(null);
    const parsed = nextText.trim() === "" ? null : Number(nextText);
    const equipNum = effectiveEquipmentId === "" ? null : Number(effectiveEquipmentId);

    if (nextText.trim() === "" && !trimmedReason && !equipNum) {
      onChange(nextText, null);
      return;
    }

    onChange(nextText, {
      value: parsed != null && Number.isFinite(parsed) ? parsed : null,
      unit: targetUnit,
      readingId: null,
      equipmentId: equipNum,
      manualReason: manualReason || null
    });
  };

  const handleReasonChange = (nextReason: string) => {
    const parsed = value.trim() === "" ? null : Number(value);
    const equipNum = effectiveEquipmentId === "" ? null : Number(effectiveEquipmentId);
    onChange(value, {
      value: value.trim() !== "" && parsed != null && Number.isFinite(parsed) ? parsed : null,
      unit: targetUnit,
      readingId: null,
      equipmentId: equipNum,
      manualReason: nextReason
    });
  };

  const handleSelectRecentReading = (readingIdRaw: string) => {
    if (readingIdRaw === "") return;
    const idNum = Number(readingIdRaw);
    const reading = recentReadings.find((r) => r.id === idNum);
    if (!reading || !effectiveEquipmentId) return;
    applyReading(reading, Number(effectiveEquipmentId));
  };

  const handleClearReading = () => {
    setCaptureError(null);
    setManualModeExpanded(true);
    const parsed = value.trim() === "" ? null : Number(value);
    onChange(value, {
      value: parsed != null && Number.isFinite(parsed) ? parsed : null,
      unit: targetUnit,
      readingId: null,
      equipmentId: effectiveEquipmentId === "" ? null : Number(effectiveEquipmentId),
      manualReason: manualReason || null
    });
  };

  const equipLabel = kind === "Weight" ? t("captureField.balanceLabel") : t("captureField.meterLabel");

  return (
    <Stack spacing={1} sx={{ width: "100%" }}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "flex-start" } }}>
        <FormControl size="small" sx={{ minWidth: compact ? 150 : 190 }} error={missingEquipmentForTyped}>
          <InputLabel id={`${uid}-equip-label`}>{equipLabel}</InputLabel>
          <Select
            labelId={`${uid}-equip-label`}
            label={equipLabel}
            value={effectiveEquipmentId}
            disabled={disabled}
            onChange={(e) =>
              handleEquipmentSelect(String(e.target.value) === "" ? "" : Number(e.target.value))
            }
          >
            <MenuItem value="">
              <em>{t("captureField.selectInstrument")}</em>
            </MenuItem>
            {connectedEquipment.map((eq) => (
              <MenuItem key={eq.id} value={eq.id}>
                {eq.code} — {eq.name}
              </MenuItem>
            ))}
          </Select>
          {missingEquipmentForTyped && (
            <FormHelperText>{t("captureField.selectInstrumentError")}</FormHelperText>
          )}
        </FormControl>

        <TextField
          size="small"
          type="number"
          fullWidth={!compact}
          label={label}
          value={value}
          placeholder={placeholder}
          onChange={(e) => handleValueTextChange(e.target.value)}
          onKeyDown={onInputKeyDown}
          inputRef={inputRef}
          disabled={disabled}
          required={required}
          error={Boolean(errorText)}
          helperText={helperText}
          slotProps={{
            htmlInput: {
              min: 0,
              step: "any",
              dir: "ltr",
              "aria-label": ariaLabel ?? label,
              "aria-describedby": ariaDescribedBy,
              ...inputDataAttributes,
              style: { fontVariantNumeric: "tabular-nums" }
            },
            input:
              targetUnit && targetUnit !== "pH"
                ? { endAdornment: <InputAdornment position="end">{targetUnit}</InputAdornment> }
                : undefined
          }}
          sx={compact ? { minWidth: 130 } : undefined}
        />
      </Stack>

      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
        {webSerialSupported ? (
          <>
            {!portConnected ? (
              <Button
                size="small"
                variant="outlined"
                startIcon={<UsbIcon />}
                onClick={() => void handleConnect()}
                disabled={disabled || connecting || !effectiveEquipmentId}
                sx={{ textTransform: "none" }}
              >
                {t("captureField.connect")}
              </Button>
            ) : (
              <Button
                size="small"
                variant="outlined"
                color="secondary"
                startIcon={<LinkOffIcon />}
                onClick={() => void disconnectPort()}
                disabled={disabled}
                sx={{ textTransform: "none" }}
              >
                {t("captureField.disconnect")}
              </Button>
            )}
            <Button
              size="small"
              variant="contained"
              startIcon={<SensorsIcon />}
              onClick={() => void handleRead()}
              disabled={disabled || !portConnected || readingBusy}
              sx={{ textTransform: "none" }}
            >
              {readingBusy ? t("captureField.reading") : t("captureField.read")}
            </Button>
          </>
        ) : (
          <Typography variant="caption" color="text.secondary" data-testid="no-web-serial-notice">
            {t("captureField.noWebSerial")}
          </Typography>
        )}

        {effectiveEquipmentId !== "" && (
          <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
            <FormControl size="small" sx={{ minWidth: 185 }}>
              <InputLabel id={`${uid}-recent-label`}>{t("captureField.selectRecentReading")}</InputLabel>
              <Select
                labelId={`${uid}-recent-label`}
                label={t("captureField.selectRecentReading")}
                value={isReadingSelected ? String(captureValue?.readingId ?? "") : ""}
                disabled={disabled || loadingReadings}
                onChange={(e) => handleSelectRecentReading(String(e.target.value))}
              >
                {recentReadings.length === 0 && (
                  <MenuItem value="" disabled>
                    <em>{t("captureField.noRecentReadings")}</em>
                  </MenuItem>
                )}
                {recentReadings.map((r) => {
                  const isUnusable = r.isUsed || r.parseStatus !== "Ok" || r.value == null;
                  const timeStr = r.receivedAtUtc ? r.receivedAtUtc.slice(11, 19) : "";
                  const optionText = r.isUsed
                    ? t("captureField.readingOptionUsed", {
                        id: r.id,
                        value: r.value ?? r.valueText ?? "",
                        unit: r.unit ?? "",
                        time: timeStr
                      })
                    : r.parseStatus === "Unstable"
                    ? t("captureField.readingOptionUnstable", {
                        id: r.id,
                        valueText: r.valueText ?? "",
                        time: timeStr
                      })
                    : r.parseStatus !== "Ok"
                    ? t("captureField.readingOptionError", {
                        id: r.id,
                        status: r.parseStatus,
                        time: timeStr
                      })
                    : t("captureField.readingOption", {
                        id: r.id,
                        value: r.value ?? r.valueText ?? "",
                        unit: r.unit ?? "",
                        route: r.route,
                        time: timeStr
                      });
                  return (
                    <MenuItem key={r.id} value={String(r.id)} disabled={isUnusable}>
                      {optionText}
                    </MenuItem>
                  );
                })}
              </Select>
            </FormControl>
            <Tooltip title={t("captureField.refreshReadings")}>
              <span>
                <IconButton
                  size="small"
                  aria-label={t("captureField.refreshReadings")}
                  disabled={disabled || loadingReadings}
                  onClick={() => void loadRecentReadings(Number(effectiveEquipmentId))}
                >
                  <RefreshIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </Stack>
        )}

        {!isReadingSelected && !showReasonInput && (
          <Button
            size="small"
            variant="text"
            startIcon={<EditNoteIcon />}
            disabled={disabled}
            onClick={() => setManualModeExpanded(true)}
            sx={{ textTransform: "none" }}
          >
            {t("captureField.modeManual")}
          </Button>
        )}
      </Stack>

      {isReadingSelected && (
        <Box>
          <Chip
            size="small"
            color="success"
            variant="outlined"
            icon={<SensorsIcon />}
            label={t("captureField.selectedReadingSummary", {
              id: captureValue?.readingId ?? 0,
              value: selectedReadingObj?.value ?? value,
              unit: selectedReadingObj?.unit ?? targetUnit
            })}
            onDelete={disabled ? undefined : handleClearReading}
          />
        </Box>
      )}

      {showReasonInput && (
        <TextField
          size="small"
          fullWidth
          label={t("captureField.manualReasonLabel")}
          value={manualReason}
          onChange={(e) => handleReasonChange(e.target.value)}
          disabled={disabled}
          required={hasTypedValue}
          error={reasonInvalid}
          helperText={reasonInvalid ? t("captureField.manualReasonError") : t("captureField.manualReasonHelper")}
          slotProps={{
            htmlInput: {
              minLength: 10,
              maxLength: 1000
            }
          }}
        />
      )}

      {combinedError && (
        <Alert
          severity="error"
          sx={{ py: 0.25, px: 1.25, fontSize: 12 }}
          action={
            showBalanceCheckAction && selectedEquipment && onOpenBalanceCheck ? (
              <Button
                size="small"
                color="inherit"
                variant="outlined"
                startIcon={<BalanceIcon fontSize="small" />}
                onClick={() => onOpenBalanceCheck(selectedEquipment)}
                sx={{ textTransform: "none", whiteSpace: "nowrap" }}
              >
                {t("captureField.dailyCheckButton")}
              </Button>
            ) : undefined
          }
        >
          {combinedError}
        </Alert>
      )}
    </Stack>
  );
}
