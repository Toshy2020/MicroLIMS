import { useEffect, useId, useRef, useState } from "react";
import { Box, Typography, TextField, Button, Alert, Stack, Divider } from "@mui/material";
import VerifiedUserIcon from "@mui/icons-material/VerifiedUser";
import { AppDialog } from "./AppDialog";
import { useAuth } from "../contexts/AuthContext";
import { formatRoleName } from "../utils/userDisplay";
import { hasServerCode, serverMessage } from "../utils/errorMessage";
import { useTranslation } from "../i18n";
import { useReportDialogWrite } from "./DialogBusyContext";
import { isAxiosError } from "axios";
import { useDiscardGuard } from "../hooks/useDiscardGuard";

// A second person's credentials, for changes two people must sign.
export interface SecondSignature {
  username: string;
  password: string;
}

// The detailed layout: what is signed as labelled facts, the whole reason that is sent, and an optional warning.
export interface SignatureDetails {
  facts: { label: string; value: string }[];
  // Left out when the reason is typed in this window (the comment field).
  reason?: { label: string; value: string };
  warning?: string;
  // Facts side by side on wider screens, for a long list that would push the signer's name out of view.
  twoColumns?: boolean;
}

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
  // Changes that need a second, different person (for example skipping a monitoring
  // occurrence) ask for their username and password as well.
  requireSecondSigner?: boolean;
  secondSignerHint?: string;
  secondSignerReason?: { label: string; value: string; onChange: (value: string) => void };
  focusCancel?: boolean;
  // Narrower window with the signer's username, the details above the meaning, and both read out as its description.
  details?: SignatureDetails;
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
  onConfirm: (password: string, second?: SecondSignature) => Promise<void>;
}

/**
 * @component SignatureDialog
 * @status Stable
 * @purpose 21 CFR Part 11 signing UI: the signer's own name/role (read-only via `formatRoleName`),
 * the meaning of the signature in plain language, a password field
 * (re-verified server-side - being logged in is not sufficient), and an
 * optional comment. On failure the server's message is shown and the
 * password is cleared, but the dialog stays open.
 * @tokens Respects active light/dark theme natively (`background.paper`, `action.hover`, `divider`).
 * @a11y Focuses password input on open, announces validation errors via `<Alert>`, and supports `Escape` dismissal.
 */
export function SignatureDialog({
  open, context, meaningStatement, meaningStatementTranslation, showComment = false, commentLabel, comment, onCommentChange, commentRequired = false,
  requireSecondSigner = false, secondSignerHint, secondSignerReason, focusCancel = false, details, meaningStatus, signerUsername, commentFieldRequired = false, askBeforeDiscard = false, onReload, reloadCodes, blockedReason, blockedAction, warning,
  onCancel, onConfirm
}: SignatureDialogProps) {
  const { t, i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const { fullName, username, role, roleName, signInMethod } = useAuth();
  const isDirectoryUser = signInMethod === "Directory";
  const [password, setPassword] = useState("");
  const [secondUsername, setSecondUsername] = useState("");
  const [secondPassword, setSecondPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState(false);
  useReportDialogWrite(submitting);
  const factsId = useId();
  const warningId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!open) inFlightRef.current = false;
  }, [open]);

  const hasStatement = Boolean(meaningStatement?.trim());
  const complete = !blockedReason && hasStatement && !!password && (!signerUsername || !!signerUsername.value.trim()) && (!commentRequired || !!comment?.trim()) && (!requireSecondSigner
    || (!!secondUsername.trim() && !!secondPassword && (!secondSignerReason || !!secondSignerReason.value.trim())));

  const handleConfirm = async () => {
    if (inFlightRef.current || submitting || !complete) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setError(null);
    setConflict(false);
    try {
      await onConfirm(password, requireSecondSigner ? { username: secondUsername.trim(), password: secondPassword } : undefined);
      setPassword("");
      setSecondPassword("");
    } catch (e: unknown) {
      setError(serverMessage(e) ?? t("signature.failed"));
      setConflict((isAxiosError(e) && e.response?.status === 409) || !!reloadCodes?.some((code) => hasServerCode(e, code)));
      setPassword("");
      setSecondPassword("");
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCancel = () => {
    setPassword("");
    setSecondUsername("");
    setSecondPassword("");
    setError(null);
    setConflict(false);
    onCancel();
  };
  const reload = () => {
    setPassword("");
    setSecondPassword("");
    setError(null);
    setConflict(false);
    onReload?.();
  };
  const dirty = askBeforeDiscard && !!(comment?.trim() || signerUsername?.value.trim() || secondUsername.trim()
    || secondSignerReason?.value.trim());
  const guard = useDiscardGuard(dirty, handleCancel);

  return (
    <>
    <AppDialog
      open={open}
      title={t("signature.title")}
      titleIcon={<VerifiedUserIcon color="primary" />}
      titleSx={{ fontWeight: 700 }}
      maxWidth={details ? "sm" : "md"}
      describedBy={details ? (details.warning ? `${factsId} ${warningId}` : factsId) : undefined}
      dividers
      busy={submitting}
      onClose={guard.requestClose}
      initialFocusRef={focusCancel ? cancelRef : undefined}
      actions={
        <>
          <Button ref={cancelRef} autoFocus={focusCancel} onClick={guard.requestClose} disabled={submitting}>{t("actions.cancel")}</Button>
          <Button variant="contained" onClick={handleConfirm} disabled={!complete || submitting}>
            {submitting ? t("signature.signing") : t("actions.sign")}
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
        {signerUsername ? (
          <TextField label={signerUsername.label} value={signerUsername.value} required autoComplete="off"
            helperText={signerUsername.hint} onChange={(event) => signerUsername.onChange(event.target.value)} />
        ) : (
          <Box>
            <Typography sx={{ fontWeight: 700 }}>{fullName ?? username}</Typography>
            {details && <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{username}</Typography>}
            <Typography sx={{ fontSize: 13, color: "text.secondary" }}>{formatRoleName(role, roleName, t)}</Typography>
          </Box>
        )}
        {context && <Typography variant="body2">{context}</Typography>}
        {details && (
          <>
            <Box component="dl" id={factsId} sx={{ m: 0, display: "grid", gap: 1, gridTemplateColumns: { xs: "1fr", sm: details.twoColumns ? "1fr 1fr" : "1fr" } }}>
              {[...details.facts, ...(details.reason ? [details.reason] : [])].map((fact) => (
                <Box key={fact.label}>
                  <Typography component="dt" variant="caption" color="text.secondary">{fact.label}</Typography>
                  <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                    {fact.value}
                  </Typography>
                </Box>
              ))}
            </Box>
            {details.warning && <Alert severity="warning" id={warningId}>{details.warning}</Alert>}
            <Typography variant="caption" color="text.secondary" sx={{ mb: -1.5 }}>{t("signature.meaningLabel")}</Typography>
          </>
        )}
        {/* The recorded statement is English: it stays first and left-to-right in both languages. */}
        <Alert
          severity={hasStatement || meaningStatus?.loading ? "info" : "error"}
          action={!hasStatement && meaningStatus && !meaningStatus.loading
            ? <Button color="inherit" size="small" onClick={meaningStatus.onRetry}>{t("actions.retry")}</Button>
            : undefined}
        >
          {!hasStatement ? t(meaningStatus?.loading ? "signature.meaningLoading" : "signature.meaningUnavailable") : isArabic ? <Box component="span" lang="en" dir="ltr" sx={{ display: "block" }}>{meaningStatement}</Box> : meaningStatement}
        </Alert>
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
          <TextField required={commentFieldRequired} label={commentLabel ?? t("signature.commentOptional")} multiline rows={2} value={comment ?? ""} onChange={(e) => onCommentChange?.(e.target.value)} />
        )}
        <TextField
          label={isDirectoryUser && !signerUsername ? t("signature.signingPassword") : t("signature.password")}
          type="password"
          autoComplete={signerUsername ? "off" : "current-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          helperText={
            isDirectoryUser && !signerUsername ? t("signature.signingPasswordHelp") : undefined
          }
          autoFocus={!focusCancel}
          required
          onKeyDown={(e) => { if (e.key === "Enter" && complete && !submitting && !inFlightRef.current) void handleConfirm(); }}
        />
        {requireSecondSigner && (
          <>
            <Divider />
            <Box>
              <Typography sx={{ fontWeight: 700 }}>{t("signature.second")}</Typography>
              <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
                {secondSignerHint ?? t("signature.secondHint")}
              </Typography>
            </Box>
            <TextField
              label={t("signature.secondUsername")} value={secondUsername} autoComplete="off" required
              onChange={(e) => setSecondUsername(e.target.value)}
            />
            <TextField
              label={t("signature.secondPassword")} type="password" value={secondPassword} autoComplete="off" required
              onChange={(e) => setSecondPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && complete && !submitting && !inFlightRef.current) void handleConfirm(); }}
            />
            {secondSignerReason && (
              <TextField required multiline label={secondSignerReason.label} value={secondSignerReason.value}
                onChange={(event) => secondSignerReason.onChange(event.target.value)} />
            )}
          </>
        )}
      </Stack>
    </AppDialog>
    {askBeforeDiscard && guard.confirmation}
    </>
  );
}
