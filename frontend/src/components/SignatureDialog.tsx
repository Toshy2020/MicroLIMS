import { useEffect, useId, useRef, useState } from "react";
import { Box, Typography, TextField, Button, Alert, AlertTitle, Avatar, Stack, InputAdornment } from "@mui/material";
import VerifiedUserIcon from "@mui/icons-material/VerifiedUser";
import { AppDialog } from "./AppDialog";
import { useAuth } from "../contexts/AuthContext";
import { formatRoleName } from "../utils/userDisplay";
import { hasServerCode, serverMessage } from "../utils/errorMessage";
import { useTranslation } from "../i18n";
import { useReportDialogWrite } from "./DialogBusyContext";
import { isAxiosError } from "axios";
import { useDiscardGuard } from "../hooks/useDiscardGuard";

// The detailed layout: what is signed as labelled facts, the whole reason that is sent, and an optional warning.
export interface SignatureDetails {
  facts: { label: string; value: string }[];
  // Left out when the reason is typed in this window (the comment field).
  reason?: { label: string; value: string };
  warning?: string;
  warningTitle?: string;
  // A short note about this signature, read before the meaning (for example who the task was assigned to).
  note?: string;
}

// A fact longer than this does not fit half the window.
const LONG_FACT = 40;

const cardSx = { border: 1, borderColor: "divider", borderRadius: 1.5, bgcolor: "background.default", px: 1.5, py: 1.25, minWidth: 0 } as const;

const initialsOf = (name: string) => {
  const words = name.trim().split(/\s+/);
  return [words[0], words.length > 1 ? words[words.length - 1] : ""].map((word) => word.charAt(0).toUpperCase()).join("");
};

interface SignatureDialogProps {
  open: boolean;
  meaningStatement: string; // plain-language statement, e.g. "I am approving this result."
  // The same statement in Arabic, shown below the English one when the interface is Arabic.
  // Only the English statement is recorded and printed; the translation helps the signer read it.
  meaningStatementTranslation?: string;
  context?: string;
  showComment?: boolean;
  commentLabel?: string;
  comment?: string;
  onCommentChange?: (value: string) => void;
  // Whether Sign stays disabled until the comment is filled (default: not required).
  commentRequired?: boolean;
  focusCancel?: boolean;
  // The approved layout: signer card, fact cards, meaning card and Show password. The facts and
  // warning are also read out as the window's description.
  details?: SignatureDetails;
  // Line under the title naming the step being signed (detailed layout).
  stepName?: string;
  // Sign button text naming the action; "Sign" when left out.
  confirmLabel?: string;
  // "error" for a signature that rejects the record.
  confirmColor?: "primary" | "error";
  commentPlaceholder?: string;
  // For a caller with its own wording for a refusal the server sent no message with.
  errorMessage?: (error: unknown) => string;
  // For a caller that can say the meaning is still loading, or load it again after a failure. Sign stays disabled either way.
  meaningStatus?: { loading: boolean; onRetry: () => void };
  // Names a signer other than the logged-in user (for example a Section Head who signs a replacement).
  // The signer is identified by username and verified with their own password on the server; the
  // printed name is recorded by the server and shown with the signature afterwards.
  signerUsername?: { label: string; value: string; onChange: (value: string) => void; hint?: string };
  // Marks the comment field as required in its label (Sign is already disabled by commentRequired).
  commentFieldRequired?: boolean;
  // Asks before closing drops a typed comment, username or reason. Passwords alone are dropped without asking.
  askBeforeDiscard?: boolean;
  // With askBeforeDiscard: a typed password alone also asks before it is dropped.
  askBeforeDiscardPassword?: boolean;
  // Longest comment the server takes for this signature.
  commentMaxLength?: number;
  // Empties the password field as soon as it is sent, not only when the answer arrives.
  clearPasswordOnSubmit?: boolean;
  // Offered beside the error when the server says the record changed (409). Nothing is retried by itself, and
  // what was typed stays; only the passwords are cleared.
  onReload?: () => void;
  // Server refusal codes that a reload also answers.
  reloadCodes?: string[];
  // Why this record cannot be signed now. Sign is disabled; what was typed stays readable.
  blockedReason?: string;
  // Something the signer should know first. It never stops the signature.
  warning?: string;
  // Offered beside blockedReason, e.g. to read the record again after that failed.
  blockedAction?: { label: string; onClick: () => void };
  onCancel: () => void;
  onConfirm: (password: string) => Promise<void>;
}

/**
 * @component SignatureDialog
 * @status Stable
 * @purpose 21 CFR Part 11 signing UI: the signer's own name/role (read-only via `formatRoleName`),
 * the meaning of the signature in plain language, a password field
 * (re-verified server-side - being logged in is not sufficient), and an
 * optional comment. On failure the server's message is shown and the
 * password is cleared, but the dialog stays open.
 * @tokens Respects active light/dark theme natively (`background.default`, `divider`, `primary`).
 * @a11y Focuses password input on open, announces validation errors via `<Alert>`, and supports `Escape` dismissal.
 */
export function SignatureDialog({
  open, context, meaningStatement, meaningStatementTranslation, showComment = false, commentLabel, comment, onCommentChange, commentRequired = false,
  focusCancel = false, details, meaningStatus, signerUsername, commentFieldRequired = false, askBeforeDiscard = false, onReload, reloadCodes, blockedReason, blockedAction, warning,
  stepName, confirmLabel, confirmColor = "primary", commentPlaceholder, errorMessage, onCancel, onConfirm,
  askBeforeDiscardPassword = false, commentMaxLength, clearPasswordOnSubmit = false
}: SignatureDialogProps) {
  const { t, i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const { fullName, username, role, roleName, signInMethod } = useAuth();
  const isDirectoryUser = signInMethod === "Directory";
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState(false);
  useReportDialogWrite(submitting);
  const factsId = useId();
  const warningId = useId();
  const noteId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const inFlightRef = useRef(false);

  // A window closed by its caller keeps nothing typed or revealed.
  useEffect(() => {
    if (open) return;
    inFlightRef.current = false;
    setSubmitting(false);
    setPassword("");
    setShowPassword(false);
    setConflict(false);
    setError(null);
  }, [open]);

  const hasStatement = Boolean(meaningStatement?.trim());
  const complete = !blockedReason && hasStatement && !!(details ? password.trim() : password) && (!signerUsername || !!signerUsername.value.trim()) && (!commentRequired || !!comment?.trim());

  const handleConfirm = async () => {
    if (inFlightRef.current || submitting || !complete) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setError(null);
    setConflict(false);
    try {
      if (clearPasswordOnSubmit) setPassword("");
      await onConfirm(password);
      setPassword("");
    } catch (e: unknown) {
      setError(errorMessage?.(e) ?? serverMessage(e) ?? t("signature.failed"));
      setPassword("");
      setShowPassword(false);
      setConflict((isAxiosError(e) && e.response?.status === 409) || !!reloadCodes?.some((code) => hasServerCode(e, code)));
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCancel = () => {
    setPassword("");
    setShowPassword(false);
    setError(null);
    setConflict(false);
    onCancel();
  };
  const reload = () => {
    setPassword("");
    setShowPassword(false);
    setError(null);
    setConflict(false);
    onReload?.();
  };
  const dirty = askBeforeDiscard && !!(comment?.trim() || signerUsername?.value.trim() || (askBeforeDiscardPassword && password));
  const guard = useDiscardGuard(dirty, handleCancel);

  // The recorded statement is English: it stays first and left-to-right in both languages.
  const statement = isArabic
    ? <Box component="span" lang="en" dir="ltr" sx={{ display: "block" }}>{meaningStatement}</Box>
    : meaningStatement;
  const missingStatement = (
    <Alert
      severity={meaningStatus?.loading ? "info" : "error"}
      action={meaningStatus && !meaningStatus.loading
        ? <Button color="inherit" size="small" onClick={meaningStatus.onRetry}>{t("actions.retry")}</Button>
        : undefined}
    >
      {t(meaningStatus?.loading ? "signature.meaningLoading" : "signature.meaningUnavailable")}
    </Alert>
  );

  const signerName = fullName ?? username ?? "";
  const signer = signerUsername ? (
    <TextField label={signerUsername.label} value={signerUsername.value} required autoComplete="off"
      helperText={signerUsername.hint} onChange={(event) => signerUsername.onChange(event.target.value)} />
  ) : details ? (
    <Box sx={{ ...cardSx, display: "flex", alignItems: "center", gap: 1.5 }}>
      <Avatar aria-hidden="true" sx={{ width: 36, height: 36, fontSize: 14, fontWeight: 700, bgcolor: "primary.main", color: "primary.contrastText" }}>
        {initialsOf(signerName)}
      </Avatar>
      <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <Typography variant="body2">
          <Box component="span" sx={{ fontWeight: 700 }}>{signerName}</Box>{" "}
          <Box component="span" sx={{ color: "text.secondary" }}>(<span>{username}</span>)</Box>
        </Typography>
        <Typography variant="body2">{formatRoleName(role, roleName, t)}</Typography>
      </Box>
    </Box>
  ) : (
    <Box>
      <Typography sx={{ fontWeight: 700 }}>{signerName}</Typography>
      <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{formatRoleName(role, roleName, t)}</Typography>
    </Box>
  );

  return (
    <>
    <AppDialog
      open={open}
      title={details ? (
        <>
          <Box component="span" sx={{ display: "block" }}>{t("signature.heading")}</Box>
          {stepName && (
            <Typography component="span" variant="body2" sx={{ display: "block", fontWeight: 400, color: "text.secondary" }}>{stepName}</Typography>
          )}
        </>
      ) : t("signature.title")}
      titleIcon={<VerifiedUserIcon color="primary" />}
      titleSx={{ fontWeight: 700 }}
      maxWidth={details ? "sm" : "md"}
      describedBy={details ? [factsId, details.warning ? warningId : null, details.note ? noteId : null].filter(Boolean).join(" ") : undefined}
      dividers
      busy={submitting}
      onClose={guard.requestClose}
      initialFocusRef={focusCancel ? cancelRef : undefined}
      actions={
        <>
          <Button ref={cancelRef} autoFocus={focusCancel} onClick={guard.requestClose} disabled={submitting}>{t("actions.cancel")}</Button>
          <Button variant="contained" color={confirmColor} onClick={handleConfirm} disabled={!complete || submitting}>
            {submitting ? t("signature.signing") : confirmLabel ?? t("actions.sign")}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        {error && (
          <Alert severity="error" action={conflict && onReload
            ? <Button color="inherit" size="small" onClick={reload}>{t("components.recordChangedBanner.reload")}</Button>
            : undefined}>
            {error}
          </Alert>
        )}
        {warning && <Alert severity="warning" role="status">{warning}</Alert>}
        {blockedReason && (
          <Alert severity="warning" role="status"
            action={blockedAction ? <Button color="inherit" onClick={blockedAction.onClick}>{blockedAction.label}</Button> : undefined}>
            {blockedReason}
          </Alert>
        )}
        {signer}
        {context && <Typography variant="body2">{context}</Typography>}
        {details && (
          <>
            <Box component="dl" id={factsId}
              sx={{ m: 0, display: "grid", gap: 1.5, gridTemplateColumns: "minmax(0, 1fr)", "@media (min-width: 360px)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" } }}>
              {[
                ...details.facts.map((fact) => ({ ...fact, wide: fact.value.length > LONG_FACT || fact.value.includes("\n") })),
                ...(details.reason ? [{ ...details.reason, wide: true }] : [])
              ].map((fact, index) => (
                <Box key={`${index}-${fact.label}`} data-wide={fact.wide} sx={{ ...cardSx, gridColumn: fact.wide ? "1 / -1" : "auto" }}>
                  <Typography component="dt" variant="caption" sx={{ display: "block", color: "text.secondary" }}>{fact.label}</Typography>
                  <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>
                    {fact.value}
                  </Typography>
                </Box>
              ))}
            </Box>
            {details.warning && (
              <Alert severity="warning" id={warningId}>
                {details.warningTitle && <AlertTitle>{details.warningTitle}</AlertTitle>}
                {details.warning}
              </Alert>
            )}
            {details.note && <Typography id={noteId} variant="body2" role="note" sx={{ fontWeight: 600 }}>{details.note}</Typography>}
          </>
        )}
        {details ? (
          <Box sx={cardSx}>
            <Typography variant="caption" sx={{ display: "block", color: "text.secondary", mb: 0.5 }}>{t("signature.meaningLabel")}</Typography>
            {hasStatement ? <Typography sx={{ fontWeight: 600 }}>{statement}</Typography> : missingStatement}
          </Box>
        ) : hasStatement ? <Alert severity="info">{statement}</Alert> : missingStatement}
        {isArabic && hasStatement && meaningStatementTranslation && meaningStatementTranslation.trim() !== meaningStatement.trim() && (
          <Box component="section" aria-label={t("signature.arabicTranslation")} sx={{ px: 2, py: 1, border: 1, borderColor: "divider", borderRadius: 1 }}>
            <Typography variant="body2">{meaningStatementTranslation}</Typography>
          </Box>
        )}
        {isArabic && (
          <Typography variant="caption" role="note" sx={{ color: "text.secondary" }}>
            {t("signature.englishRecorded")}
          </Typography>
        )}
        {showComment && (
          <TextField label={commentLabel ?? t("signature.commentOptional")} multiline rows={2} value={comment ?? ""}
            required={commentFieldRequired || (Boolean(details) && commentRequired)} placeholder={commentPlaceholder}
            onChange={(e) => onCommentChange?.(e.target.value)}
            slotProps={commentMaxLength ? { htmlInput: { maxLength: commentMaxLength } } : undefined} />
        )}
        <TextField
          label={isDirectoryUser && !signerUsername ? t("signature.signingPassword") : t("signature.password")}
          type={details && showPassword ? "text" : "password"}
          autoComplete={signerUsername ? "off" : "current-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          helperText={
            isDirectoryUser && !signerUsername ? t("signature.signingPasswordHelp") : undefined
          }
          autoFocus={!focusCancel}
          required
          slotProps={details ? {
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <Button type="button" size="small" disabled={submitting}
                    aria-label={t(showPassword ? "signature.hidePasswordLabel" : "signature.showPasswordLabel")}
                    onClick={() => setShowPassword((shown) => !shown)}>
                    {t(showPassword ? "signature.hidePassword" : "signature.showPassword")}
                  </Button>
                </InputAdornment>
              )
            }
          } : undefined}
          // Enter signs from the input only: on the Show button it shows the password.
          onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement && complete && !submitting && !inFlightRef.current) void handleConfirm(); }}
        />
      </Stack>
    </AppDialog>
    {askBeforeDiscard && guard.confirmation}
    </>
  );
}
