import { useState } from "react";
import { Box, Button, Stack, Typography } from "@mui/material";
import { EmptyState } from "../../components/lab/EmptyState";
import { PartialOutageBanner } from "../../components/lab/PartialOutageBanner";
import { VerdictBanner } from "../../components/lab/VerdictBanner";
import { LoadErrorAlert, LoadFailuresAlert } from "../../components/LoadErrorAlert";
import { RecordChangedNotice } from "../../components/RecordChangedBanner";
import { EXAMPLE_LABELS, GALLERY_COPY } from "../galleryCopy";
import { EXAMPLE_OUTAGE_SOURCES, EXAMPLE_RECORD_CHANGED_AT } from "../galleryData";
import type { GalleryComponentEntry } from "../types";

function RecordChangedDemo({ dirty }: { dirty: boolean }) {
  const [changed, setChanged] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <Stack spacing={1}>
      {changed ? (
        <RecordChangedNotice
          dirty={dirty}
          change={{
            changed,
            byMe: false,
            at: EXAMPLE_RECORD_CHANGED_AT,
            dismiss: () => setChanged(false),
          }}
          onReload={() => setMessage(GALLERY_COPY.reloadPreviewTriggered)}
        />
      ) : (
        <Button size="small" variant="outlined" onClick={() => setChanged(true)}>
          {GALLERY_COPY.resetBannerPreview}
        </Button>
      )}
      {message && (
        <Typography variant="caption" role="status" sx={{ color: "text.secondary" }}>
          {message}
        </Typography>
      )}
    </Stack>
  );
}

export const emptyStateEntry: GalleryComponentEntry = {
  id: "empty-state",
  name: "EmptyState",
  source: "src/components/lab/EmptyState.tsx",
  summary: "Standardized zero-data status block with icon badge, heading, description, and optional recovery CTA.",
  states: {
    empty: {
      render: () => (
        <EmptyState
          title={EXAMPLE_LABELS.emptyRecordsTitle}
          description={EXAMPLE_LABELS.emptyRecordsDesc}
          action={<Button variant="contained">{GALLERY_COPY.sampleAction}</Button>}
        />
      ),
    },
    loading: { notApplicable: "EmptyState is only rendered after loading completes with zero items." },
    populated: { notApplicable: "EmptyState represents the absence of records; populated views show the list/table instead." },
    partialOutage: { notApplicable: "Use PartialOutageBanner when some sources fail rather than EmptyState." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 320 }}>
          <EmptyState
            title={EXAMPLE_LABELS.emptyOverflowTitle}
            description={GALLERY_COPY.dialogOverflowText}
          />
        </Box>
      ),
    },
    error: { notApplicable: "Do not use EmptyState for load failures; use LoadErrorAlert so failure is never misread as empty data." },
    locked: { notApplicable: "EmptyState has no gated state; if an action CTA is gated, wrap the button in GatedAction." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => (
        <EmptyState
          title={EXAMPLE_LABELS.emptyMatchesTitle}
          action={<Button variant="outlined">{GALLERY_COPY.resetFilters}</Button>}
        />
      ),
    },
    signature: { notApplicable: "EmptyState does not initiate confirmation or signing." },
  },
};

export const loadErrorAlertEntry: GalleryComponentEntry = {
  id: "load-error-alert",
  name: "LoadErrorAlert",
  source: "src/components/LoadErrorAlert.tsx",
  summary: "Error alert (and LoadFailuresAlert helper) distinguishing load failures from empty lists, with optional retry action.",
  states: {
    empty: { notApplicable: "Renders nothing when no source failed." },
    loading: { notApplicable: "Shown after a request fails; during retry the caller swaps in a skeleton or busy button." },
    populated: { notApplicable: "LoadErrorAlert only renders on error." },
    partialOutage: { render: () => <LoadFailuresAlert failed={EXAMPLE_OUTAGE_SOURCES.slice(0, 2)} /> },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 360 }}>
          <LoadErrorAlert message={GALLERY_COPY.dialogOverflowText} onRetry={() => {}} />
        </Box>
      ),
    },
    error: { render: () => <LoadErrorAlert message={GALLERY_COPY.exampleError} onRetry={() => {}} /> },
    locked: { notApplicable: "LoadErrorAlert reports failed reads; it does not gate writes." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => <LoadErrorAlert message={GALLERY_COPY.exampleError} onRetry={() => {}} />,
    },
    signature: { notApplicable: "LoadErrorAlert does not initiate signing." },
  },
};

export const partialOutageBannerEntry: GalleryComponentEntry = {
  id: "partial-outage-banner",
  name: "PartialOutageBanner",
  source: "src/components/lab/PartialOutageBanner.tsx",
  summary: "Warning banner naming which supporting sources failed to load on multi-endpoint views.",
  states: {
    empty: { notApplicable: "Renders nothing when no source failed." },
    loading: { notApplicable: "Shown only after one or more sources fail." },
    populated: { notApplicable: "Hidden when all sources succeed." },
    partialOutage: { render: () => <PartialOutageBanner sources={EXAMPLE_OUTAGE_SOURCES} onRetry={() => {}} /> },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 340 }}>
          <PartialOutageBanner
            sources={["Example source with a deliberately long descriptive title 1", "Example source with a deliberately long descriptive title 2"]}
            onRetry={() => {}}
          />
        </Box>
      ),
    },
    error: { notApplicable: "Full page load failure uses LoadErrorAlert rather than PartialOutageBanner." },
    locked: { notApplicable: "PartialOutageBanner is informational and does not gate actions." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => <PartialOutageBanner sources={EXAMPLE_OUTAGE_SOURCES.slice(0, 1)} onRetry={() => {}} />,
    },
    signature: { notApplicable: "PartialOutageBanner does not initiate signing." },
  },
};

export const verdictBannerEntry: GalleryComponentEntry = {
  id: "verdict-banner",
  name: "VerdictBanner",
  source: "src/components/lab/VerdictBanner.tsx",
  summary: "Display-only status banner for the four server-returned verdicts (Pass, Fail, Pending, Inconclusive).",
  states: {
    empty: { notApplicable: "VerdictBanner requires a verdict enum value." },
    loading: { notApplicable: "Show a skeleton or Pending verdict while awaiting server evaluation." },
    populated: {
      render: () => (
        <Stack spacing={1}>
          <VerdictBanner verdict="Pass" detail="Example detail text (invented, not a real outcome)." />
          <VerdictBanner verdict="Fail" detail="Example detail text (invented, not a real outcome)." />
          <VerdictBanner verdict="Pending" detail="Example detail text (invented, not a real outcome)." />
          <VerdictBanner verdict="Inconclusive" detail="Example detail text (invented, not a real outcome)." />
        </Stack>
      ),
    },
    partialOutage: { notApplicable: "VerdictBanner shows one server verdict only." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 320 }}>
          <VerdictBanner verdict="Inconclusive" detail={GALLERY_COPY.dialogOverflowText} />
        </Box>
      ),
    },
    error: { render: () => <VerdictBanner verdict="Fail" detail={GALLERY_COPY.exampleError} /> },
    locked: { notApplicable: "VerdictBanner is read-only display text." },
    focusHover: { notApplicable: "VerdictBanner is a static status region and is not focusable." },
    signature: { notApplicable: "VerdictBanner does not initiate signing." },
  },
};

export const recordChangedBannerEntry: GalleryComponentEntry = {
  id: "record-changed-banner",
  name: "RecordChangedBanner",
  source: "src/components/RecordChangedBanner.tsx",
  summary: "Uses exported RecordChangedNotice directly (no live SignalR subscription) to notify users when another session updated a record.",
  states: {
    empty: { notApplicable: "Renders nothing when the record has not changed." },
    loading: { notApplicable: "Banner appears reactively when a change notification arrives." },
    populated: { render: () => <RecordChangedDemo dirty={false} /> },
    partialOutage: { notApplicable: "Shown directly via RecordChangedNotice props; live subscription errors are handled by LiveContext." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 340 }}>
          <RecordChangedDemo dirty={false} />
        </Box>
      ),
    },
    error: { notApplicable: "RecordChangedBanner warns about concurrent edits rather than load errors." },
    locked: { notApplicable: "Reload is only disabled while a dialog is busy; it is not permission-gated." },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => <RecordChangedDemo dirty={false} />,
    },
    signature: {
      description: "With unsaved edits (dirty=true), clicking Reload opens a destructive ConfirmationDialog before discarding edits.",
      render: () => <RecordChangedDemo dirty={true} />,
    },
  },
};
