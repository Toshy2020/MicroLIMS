import { Alert, Box, Button, Paper, Skeleton, Stack, Typography } from "@mui/material";
import { LabPage } from "../../components/lab/LabPage";
import { RecordHeader } from "../../components/lab/RecordHeader";
import { EmptyState } from "../../components/lab/EmptyState";
import { KpiStrip } from "../../components/lab/KpiStrip";
import { PartialOutageBanner } from "../../components/lab/PartialOutageBanner";
import { MetaBadge, StatusBadge } from "../../components/StatusBadge";
import { EXAMPLE_LABELS, GALLERY_COPY } from "../galleryCopy";
import {
  EXAMPLE_OUTAGE_SOURCES,
  EXAMPLE_OVERFLOW_META,
  EXAMPLE_STANDARD_META,
  makeStaticAvailability,
} from "../galleryData";
import type { GalleryComponentEntry } from "../types";

export const labPageEntry: GalleryComponentEntry = {
  id: "lab-page-header",
  name: "LabPage / PageHeader",
  source: "src/components/lab/LabPage.tsx, src/components/PageHeader.tsx",
  summary:
    "Standard page anatomy (header, KPI strip, filters, body). PageHeader itself renders the single gallery h1 above so this section demonstrates LabPage in embedded mode.",
  states: {
    empty: {
      render: () => (
        <LabPage
          title={EXAMPLE_LABELS.examplePage}
          embedded
          actions={<Button variant="contained">{GALLERY_COPY.sampleAction}</Button>}
        >
          <EmptyState title={GALLERY_COPY.noMatchesTitle} description={GALLERY_COPY.noMatchesDesc} />
        </LabPage>
      ),
    },
    loading: {
      render: () => (
        <LabPage
          title={EXAMPLE_LABELS.examplePage}
          embedded
          kpis={<KpiStrip loading tiles={[{ label: "Example A", value: null }, { label: "Example B", value: null }]} noMargin />}
        >
          <Skeleton variant="rounded" height={72} />
        </LabPage>
      ),
    },
    populated: {
      render: () => (
        <LabPage
          title={EXAMPLE_LABELS.examplePage}
          embedded
          actions={<Button variant="contained">{GALLERY_COPY.sampleAction}</Button>}
          kpis={<KpiStrip tiles={[{ label: "Example total", value: 42 }, { label: "Example open", value: 7, tone: "action" }]} noMargin />}
          filters={<Paper variant="outlined" sx={{ p: 1.5 }}><Typography variant="body2">{GALLERY_COPY.controlsHeading}</Typography></Paper>}
        >
          <Paper variant="outlined" sx={{ p: 1.5 }}><Typography variant="body2">{GALLERY_COPY.dialogBodyText}</Typography></Paper>
        </LabPage>
      ),
    },
    partialOutage: {
      render: () => (
        <LabPage title={EXAMPLE_LABELS.examplePage} embedded kpis={<PartialOutageBanner sources={EXAMPLE_OUTAGE_SOURCES.slice(0, 2)} onRetry={() => {}} />}>
          <Paper variant="outlined" sx={{ p: 1.5 }}><Typography variant="body2">{GALLERY_COPY.dialogBodyText}</Typography></Paper>
        </LabPage>
      ),
    },
    overflow: {
      description: "PageHeader itself wraps long titles and actions at the top of the gallery; LabPage wraps actions below when constrained.",
      render: () => (
        <Box sx={{ maxWidth: 360 }}>
          <LabPage
            title={EXAMPLE_LABELS.examplePage}
            embedded
            actions={
              <>
                <Button variant="contained">{GALLERY_COPY.sampleAction}</Button>
                <Button variant="outlined">{GALLERY_COPY.sampleSecondaryAction}</Button>
              </>
            }
          >
            <Paper variant="outlined" sx={{ p: 1.5 }}>
              <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{GALLERY_COPY.dialogOverflowText}</Typography>
            </Paper>
          </LabPage>
        </Box>
      ),
    },
    error: {
      render: () => (
        <LabPage title={EXAMPLE_LABELS.examplePage} embedded>
          <Alert severity="error">{GALLERY_COPY.exampleError}</Alert>
        </LabPage>
      ),
    },
    locked: {
      notApplicable: "LabPage and PageHeader provide layout only; gating belongs on individual actions via GatedAction.",
    },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => (
        <LabPage
          title={EXAMPLE_LABELS.examplePage}
          embedded
          actions={<Button variant="contained">{GALLERY_COPY.sampleAction}</Button>}
        >
          <Typography variant="body2" sx={{ color: "text.secondary" }}>{GALLERY_COPY.dialogBodyText}</Typography>
        </LabPage>
      ),
    },
    signature: {
      notApplicable: "LabPage and PageHeader do not initiate confirmation or electronic signing directly.",
    },
  },
};

export const recordHeaderEntry: GalleryComponentEntry = {
  id: "record-header",
  name: "RecordHeader",
  source: "src/components/lab/RecordHeader.tsx",
  summary: "Unified heading block for a single record (identifier, kind, badges, metadata, gated actions, banner). Rendered with headingLevel='span' inside cards.",
  states: {
    empty: {
      render: () => <RecordHeader headingLevel="span" title={EXAMPLE_LABELS.exampleNewRecord} />,
    },
    loading: {
      render: () => (
        <Stack spacing={1}>
          <Skeleton variant="text" width={220} height={32} />
          <Skeleton variant="text" width={340} />
        </Stack>
      ),
    },
    populated: {
      render: () => (
        <RecordHeader
          headingLevel="span"
          kind="Example record type"
          identifier="SAMPLE-0001 (example)"
          name="Invented record title for visual review"
          badges={[<StatusBadge key="s" status="InTesting" />, <MetaBadge key="m" label="Example tag" />]}
          meta={EXAMPLE_STANDARD_META}
          actions={[{ key: "a1", element: <Button size="small" variant="contained">{GALLERY_COPY.sampleAction}</Button> }]}
          historyAction={<Button size="small" variant="outlined">{GALLERY_COPY.historyAction}</Button>}
          signaturesAction={<Button size="small" variant="outlined">{GALLERY_COPY.signaturesAction}</Button>}
        />
      ),
    },
    partialOutage: {
      render: () => (
        <RecordHeader
          headingLevel="span"
          identifier="SAMPLE-0002 (example)"
          banner={<PartialOutageBanner sources={EXAMPLE_OUTAGE_SOURCES.slice(0, 1)} onRetry={() => {}} />}
          actions={[
            {
              key: "g1",
              element: <Button size="small" variant="contained">{GALLERY_COPY.gatedRefusedLabel}</Button>,
              gate: { action: "exampleAction", availability: makeStaticAvailability({}, { failed: true }) },
            },
          ]}
        />
      ),
    },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 420 }}>
          <RecordHeader
            headingLevel="span"
            kind="Example kind with a long descriptive label for wrapping"
            identifier="SAMPLE-0001-EXTENDED-IDENTIFIER-EXAMPLE-0000000001"
            name={GALLERY_COPY.dialogOverflowText}
            nameInHeading
            badges={[<StatusBadge key="s" status="PendingReview" />, <StatusBadge key="s2" status="OnHold" />]}
            meta={EXAMPLE_OVERFLOW_META}
          />
        </Box>
      ),
    },
    error: {
      render: () => (
        <RecordHeader
          headingLevel="span"
          identifier="SAMPLE-0003 (example)"
          banner={<Alert severity="error">{GALLERY_COPY.exampleError}</Alert>}
        />
      ),
    },
    locked: {
      render: () => (
        <RecordHeader
          headingLevel="span"
          identifier="SAMPLE-0004 (example)"
          badges={[<StatusBadge key="s" status="Blocked" />, <MetaBadge key="l" label="Locked" locked />]}
          actions={[
            {
              key: "g1",
              element: <Button size="small" variant="contained">{GALLERY_COPY.gatedRefusedLabel}</Button>,
              gate: {
                action: "approve",
                availability: makeStaticAvailability({
                  approve: { allowed: false, reason: "Example lock reason: prerequisites are incomplete." },
                }),
              },
            },
          ]}
        />
      ),
    },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => (
        <RecordHeader
          headingLevel="span"
          identifier="SAMPLE-0005 (example)"
          actions={[{ key: "a1", element: <Button size="small" variant="contained">{GALLERY_COPY.sampleAction}</Button> }]}
          historyAction={<Button size="small" variant="outlined">{GALLERY_COPY.historyAction}</Button>}
        />
      ),
    },
    signature: {
      notApplicable: "RecordHeader only hosts a caller-provided button; signing happens in SignatureDialog.",
    },
  },
};
