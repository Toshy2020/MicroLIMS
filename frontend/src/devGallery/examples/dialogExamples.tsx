import { useState } from "react";
import { Alert, Button, Stack, TextField, Typography } from "@mui/material";
import { AppDialog } from "../../components/AppDialog";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { DialogBodySkeleton } from "../../components/DialogBodySkeleton";
import { FormDialog } from "../../components/lab/FormDialog";
import { SignatureDialog } from "../../components/SignatureDialog";
import { MetaBadge } from "../../components/StatusBadge";
import { EXAMPLE_LABELS, GALLERY_COPY } from "../galleryCopy";
import type { GalleryComponentEntry } from "../types";

function AppDialogLauncher({ mode }: { mode: "default" | "loading" | "overflow" | "empty" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outlined" onClick={() => setOpen(true)}>
        {`${GALLERY_COPY.openAppDialog} (${mode})`}
      </Button>
      <AppDialog
        open={open}
        title={EXAMPLE_LABELS.appDialogTitle}
        titleActions={<MetaBadge label={GALLERY_COPY.dialogTitleAction} />}
        subHeader={mode === "default" ? <Alert severity="info" sx={{ mx: 3, mt: 1 }}>{GALLERY_COPY.dialogSubHeader}</Alert> : undefined}
        dividers
        busy={mode === "loading"}
        onClose={() => setOpen(false)}
        actions={<Button onClick={() => setOpen(false)} disabled={mode === "loading"}>{GALLERY_COPY.closePreview}</Button>}
      >
        {mode === "loading" ? (
          <DialogBodySkeleton blocks={3} />
        ) : mode === "overflow" ? (
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{GALLERY_COPY.dialogOverflowText}</Typography>
        ) : mode === "empty" ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>{EXAMPLE_LABELS.appDialogEmptyBody}</Typography>
        ) : (
          <Typography variant="body2">{GALLERY_COPY.dialogBodyText}</Typography>
        )}
      </AppDialog>
    </>
  );
}

function FormDialogLauncher({ mode }: { mode: "default" | "error" | "loading" | "destructive" }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(mode === "default" ? "SAMPLE-0001 (example)" : "");
  const [feedback, setFeedback] = useState<string | null>(null);
  const label =
    mode === "error"
      ? GALLERY_COPY.openFormErrorDialog
      : mode === "loading"
        ? GALLERY_COPY.openFormLoadingDialog
        : mode === "destructive"
          ? GALLERY_COPY.openFormDestructiveDialog
          : GALLERY_COPY.openFormDialog;

  return (
    <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
      <Button variant="outlined" color={mode === "destructive" ? "error" : "primary"} onClick={() => setOpen(true)}>
        {label}
      </Button>
      {feedback && <Typography variant="caption" role="status" sx={{ color: "text.secondary" }}>{feedback}</Typography>}
      <FormDialog
        open={open}
        title={EXAMPLE_LABELS.formDialogTitle}
        submitLabel={mode === "destructive" ? GALLERY_COPY.removePreview : GALLERY_COPY.savePreview}
        submitting={mode === "loading"}
        destructive={mode === "destructive"}
        error={mode === "error" ? GALLERY_COPY.exampleError : null}
        onClose={() => setOpen(false)}
        onSubmit={() => {
          setFeedback(`${GALLERY_COPY.formSubmittedPrefix} ${name || "(blank)"}`);
          setOpen(false);
        }}
      >
        <TextField
          label={GALLERY_COPY.formFieldName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          error={mode === "error"}
          helperText={mode === "error" ? GALLERY_COPY.formFieldError : undefined}
        />
        <TextField label={GALLERY_COPY.formFieldNote} multiline rows={2} defaultValue="Invented example note" />
      </FormDialog>
    </Stack>
  );
}

function ConfirmDialogLauncher({ destructive = false, loading = false }: { destructive?: boolean; loading?: boolean }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const label = loading
    ? GALLERY_COPY.openLoadingConfirmDialog
    : destructive
      ? GALLERY_COPY.openDestructiveConfirmDialog
      : GALLERY_COPY.openConfirmDialog;

  return (
    <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
      <Button variant="outlined" color={destructive ? "error" : "primary"} onClick={() => setOpen(true)}>
        {label}
      </Button>
      {feedback && <Typography variant="caption" role="status" sx={{ color: "text.secondary" }}>{feedback}</Typography>}
      <ConfirmationDialog
        open={open}
        destructive={destructive}
        loading={loading}
        title={destructive ? EXAMPLE_LABELS.destructiveConfirmTitle : EXAMPLE_LABELS.confirmDialogTitle}
        message={destructive ? GALLERY_COPY.destructiveConfirmMessage : GALLERY_COPY.confirmMessage}
        confirmText={destructive ? GALLERY_COPY.removePreview : GALLERY_COPY.confirmPreview}
        cancelText={GALLERY_COPY.cancelPreview}
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          setFeedback(`${GALLERY_COPY.confirmedPrefix} ${destructive ? "destructive" : "standard"}`);
          setOpen(false);
        }}
      />
    </Stack>
  );
}

function SignatureDialogLauncher({ mode }: { mode: "single" | "dual" | "missingMeaning" | "details" }) {
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [secondReason, setSecondReason] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const buttonLabel =
    mode === "dual"
      ? GALLERY_COPY.openSignatureSecondDialog
      : mode === "missingMeaning"
        ? GALLERY_COPY.openSignatureMissingMeaningDialog
        : mode === "details"
          ? GALLERY_COPY.openSignatureDetailsDialog
          : GALLERY_COPY.openSignatureDialog;

  return (
    <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
      <Alert severity="info">{GALLERY_COPY.signaturePreviewBanner}</Alert>
      <Button variant="contained" onClick={() => { setResult(null); setOpen(true); }}>
        {buttonLabel}
      </Button>
      {result && <Alert severity="success" role="status">{result}</Alert>}
      <SignatureDialog
        open={open}
        context={mode === "details" ? undefined : GALLERY_COPY.signatureContext}
        {...(mode === "details"
          ? {
              details: {
                facts: [...GALLERY_COPY.signatureFacts],
                reason: GALLERY_COPY.signatureReason,
                warningTitle: GALLERY_COPY.signatureWarningTitle,
                warning: GALLERY_COPY.signatureWarning
              },
              stepName: GALLERY_COPY.signatureStepName,
              confirmLabel: GALLERY_COPY.signatureConfirmLabel
            }
          : {})}
        meaningStatement={mode === "missingMeaning" ? "" : GALLERY_COPY.signatureMeaning}
        showComment
        commentLabel={GALLERY_COPY.signatureCommentLabel}
        comment={comment}
        onCommentChange={setComment}
        requireSecondSigner={mode === "dual"}
        secondSignerHint={GALLERY_COPY.signatureSecondHint}
        secondSignerReason={mode === "dual" ? { label: GALLERY_COPY.signatureSecondReasonLabel, value: secondReason, onChange: setSecondReason } : undefined}
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          setResult(`${GALLERY_COPY.signatureSubmittedPrefix} mode=${mode}`);
          setOpen(false);
        }}
      />
    </Stack>
  );
}

export const appDialogEntry: GalleryComponentEntry = {
  id: "app-dialog",
  name: "AppDialog",
  source: "src/components/AppDialog.tsx",
  summary: "Shared base dialog shell owning title h2 semantics, close button, sub-header, dividers, busy guards, and focus handling.",
  states: {
    empty: { render: () => <AppDialogLauncher mode="empty" /> },
    loading: { render: () => <AppDialogLauncher mode="loading" /> },
    populated: { render: () => <AppDialogLauncher mode="default" /> },
    partialOutage: { notApplicable: "AppDialog is a generic shell; embed PartialOutageBanner in children when needed." },
    overflow: { render: () => <AppDialogLauncher mode="overflow" /> },
    error: { notApplicable: "AppDialog has no error prop; render an Alert inside children or use FormDialog." },
    locked: { notApplicable: "Busy dismissal guard is shown in Loading; action gating uses GatedAction." },
    focusHover: { description: GALLERY_COPY.focusHint, render: () => <AppDialogLauncher mode="default" /> },
    signature: { notApplicable: "AppDialog is the shell beneath SignatureDialog and ConfirmationDialog." },
  },
};

export const formDialogEntry: GalleryComponentEntry = {
  id: "form-dialog",
  name: "FormDialog",
  source: "src/components/lab/FormDialog.tsx",
  summary: "Standard form modal with Enter-to-submit wiring, busy spinner, error alert, and destructive Cancel auto-focus.",
  states: {
    empty: { render: () => <FormDialogLauncher mode="default" /> },
    loading: { render: () => <FormDialogLauncher mode="loading" /> },
    populated: { render: () => <FormDialogLauncher mode="default" /> },
    partialOutage: { notApplicable: "Place PartialOutageBanner inside FormDialog children when supporting lookups fail." },
    overflow: { notApplicable: "Overflow wrapping is handled by the underlying AppDialog body." },
    error: { render: () => <FormDialogLauncher mode="error" /> },
    locked: { notApplicable: "Individual submit disable uses submitDisabled; server gating uses GatedAction." },
    focusHover: { description: GALLERY_COPY.focusHint, render: () => <FormDialogLauncher mode="default" /> },
    signature: { render: () => <FormDialogLauncher mode="destructive" /> },
  },
};

export const confirmationDialogEntry: GalleryComponentEntry = {
  id: "confirmation-dialog",
  name: "ConfirmationDialog",
  source: "src/components/ConfirmationDialog.tsx",
  summary: "Standard confirmation modal. Destructive mode uses role='alertdialog' and auto-focuses Cancel.",
  states: {
    empty: { notApplicable: "ConfirmationDialog always requires a message." },
    loading: { render: () => <ConfirmDialogLauncher loading /> },
    populated: { render: () => <ConfirmDialogLauncher /> },
    partialOutage: { notApplicable: "ConfirmationDialog asks a single yes/no question." },
    overflow: { notApplicable: "Long messages wrap inside the AppDialog content slot." },
    error: { notApplicable: "ConfirmationDialog has no error prop; show errors via toast or FormDialog." },
    locked: { notApplicable: "Use confirmDisabled when the caller needs to hold confirmation disabled." },
    focusHover: { description: GALLERY_COPY.focusHint, render: () => <ConfirmDialogLauncher /> },
    signature: { render: () => <ConfirmDialogLauncher destructive /> },
  },
};

export const signatureDialogEntry: GalleryComponentEntry = {
  id: "signature-dialog",
  name: "SignatureDialog",
  source: "src/components/SignatureDialog.tsx",
  summary: "21 CFR Part 11 signing dialog preview. Opened by a button; submitting never signs anything and sends zero network requests.",
  states: {
    empty: { notApplicable: "SignatureDialog requires a meaningStatement (empty statement triggers the error state below)." },
    loading: { notApplicable: "Submitting spinner is shown only while an async onConfirm handler is pending; preview resolves immediately." },
    populated: { notApplicable: "See Signature / confirmation for the interactive preview launcher." },
    partialOutage: { notApplicable: "SignatureDialog verifies one signing action only." },
    overflow: { notApplicable: "Long statements wrap inside AppDialog's Alert container." },
    error: { render: () => <SignatureDialogLauncher mode="missingMeaning" /> },
    locked: { notApplicable: "Sign stays disabled until required fields are filled; permission gating belongs on the button opening the dialog." },
    focusHover: { description: GALLERY_COPY.focusHint, render: () => <SignatureDialogLauncher mode="single" /> },
    signature: {
      render: () => (
        <Stack spacing={2} sx={{ alignItems: "flex-start" }}>
          <SignatureDialogLauncher mode="single" />
          <SignatureDialogLauncher mode="dual" />
          <SignatureDialogLauncher mode="details" />
        </Stack>
      ),
    },
  },
};
