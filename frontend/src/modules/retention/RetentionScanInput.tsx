import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import QrCodeScannerOutlinedIcon from "@mui/icons-material/QrCodeScannerOutlined";
import { Alert, Box, Button, CircularProgress, IconButton, InputAdornment, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { CameraScanDialog } from "../../components/labels/CameraScanDialog";
import { useTranslation } from "../../i18n";
import type { RetentionScanMatchDto } from "../../services/retentionService";
import { serverMessage } from "../../utils/errorMessage";
import { idStyle } from "./RetentionFields";
import { useRetentionScanResolve } from "./useRetentionScanResolve";

function resolveScanErrorMessage(err: unknown, fallback: string): string {
  const fromServer = serverMessage(err);
  if (fromServer && fromServer.trim()) return fromServer;
  if (err instanceof Error && err.message.trim()) return err.message;
  return fallback;
}

export function RetentionScanInput({
  label,
  helperText,
  disabled,
  resetKey,
  autoFocus,
  focusToken,
  inputRef: givenRef,
  onResolveMatch
}: {
  label: string;
  helperText?: string;
  disabled?: boolean;
  /** A new value clears the box and drops an answer still on its way. */
  resetKey?: string | number;
  autoFocus?: boolean;
  /** A new non-zero value moves the cursor here. */
  focusToken?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  onResolveMatch: (match: RetentionScanMatchDto, signal: AbortSignal, raw: string) => Promise<string | void>;
}) {
  const { t } = useTranslation("retention");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const { resolve, pending, cancel } = useRetentionScanResolve();
  const ownRef = useRef<HTMLInputElement | null>(null);
  const inputRef = givenRef ?? ownRef;
  const hasCamera = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function";

  useEffect(() => {
    cancel();
    setValue("");
    setError(null);
    setAnnouncement(null);
  }, [resetKey, cancel]);

  useEffect(() => {
    if (focusToken) inputRef.current?.focus();
  }, [focusToken, inputRef]);

  async function submit(overrideValue?: string) {
    const raw = (overrideValue ?? value).trim();
    if (!raw || disabled) return;
    setValue("");
    setError(null);
    setAnnouncement(null);
    if (overrideValue === undefined) inputRef.current?.focus();
    try {
      const resultText = await resolve(raw, async (match, signal) => {
        const message = await onResolveMatch(match, signal, raw);
        return message ?? t("scan.resolvedStatus", { code: match.code });
      });
      if (resultText !== null) {
        setAnnouncement(resultText);
      }
    } catch (e) {
      setError(resolveScanErrorMessage(e, t("scan.failed")));
    }
  }

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <TextField
          inputRef={inputRef}
          autoFocus={autoFocus}
          size="small"
          fullWidth
          label={label}
          helperText={helperText}
          disabled={disabled}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              void submit();
            }
          }}
          slotProps={{
            htmlInput: {
              "aria-busy": pending || undefined
            },
            input: {
              sx: idStyle,
              endAdornment: pending ? (
                <InputAdornment position="end">
                  <CircularProgress size={16} aria-label={t("scan.resolvingAria")} />
                </InputAdornment>
              ) : undefined
            }
          }}
        />
        <Button
          type="button"
          variant="outlined"
          size="small"
          disabled={disabled || pending || !value.trim()}
          onClick={() => void submit()}
          startIcon={<QrCodeScannerOutlinedIcon fontSize="small" />}
          sx={{ whiteSpace: "nowrap", flexShrink: 0 }}
        >
          {t("scan.button")}
        </Button>
        {hasCamera && (
          <Tooltip title={t("common:components.scanField.scanCamera")}>
            <span>
              <IconButton
                type="button"
                size="small"
                aria-label={t("common:components.scanField.scanCamera")}
                disabled={disabled}
                onClick={() => setCameraOpen(true)}
              >
                <PhotoCameraOutlinedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        )}
      </Stack>
      {hasCamera && (
        <CameraScanDialog
          open={cameraOpen}
          onClose={() => setCameraOpen(false)}
          onDetected={(code) => void submit(code)}
        />
      )}
      {announcement && !error && (
        <Typography variant="caption" color="text.secondary" role="status" aria-live="polite" sx={{ display: "block", mt: 0.75 }}>
          {announcement}
        </Typography>
      )}
      {error && (
        <Alert severity="error" role="alert" aria-live="polite" sx={{ mt: 1 }}>
          {error}
        </Alert>
      )}
    </Box>
  );
}
