import { Box, Button, Skeleton, Stack, Typography } from "@mui/material";
import { CriteriaCard } from "../../components/lab/CriteriaCard";
import { ResultSection } from "../../components/lab/ResultSection";
import { TableSkeleton } from "../../components/TableSkeleton";
import { WorkspaceSkeleton } from "../../components/WorkspaceSkeleton";
import { DialogBodySkeleton } from "../../components/DialogBodySkeleton";
import { GatedAction } from "../../components/GatedAction";
import { EXAMPLE_LABELS, GALLERY_COPY } from "../galleryCopy";
import { EXAMPLE_CRITERIA_ROWS, makeStaticAvailability } from "../galleryData";
import type { GalleryComponentEntry } from "../types";

export const criteriaCardEntry: GalleryComponentEntry = {
  id: "criteria-card",
  name: "CriteriaCard",
  source: "src/components/lab/CriteriaCard.tsx",
  summary: "Read-only table card showing governing acceptance criteria above result entry (invented non-scientific text only).",
  states: {
    empty: {
      description: "Renders headers with an empty table body (no dedicated empty-row message).",
      render: () => <CriteriaCard rows={[]} />,
    },
    loading: { notApplicable: "CriteriaCard has no loading prop; render a Skeleton while loading criteria." },
    populated: { render: () => <CriteriaCard rows={EXAMPLE_CRITERIA_ROWS} /> },
    partialOutage: { notApplicable: "CriteriaCard shows one criteria list only." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 360 }}>
          <CriteriaCard
            rows={[
              {
                parameter: "ExampleParameterWithVeryLongNameForWrappingCheck_EXAMPLE",
                criterion: GALLERY_COPY.dialogOverflowText,
                unit: "example-unit",
                source: "DOC-EX-0000000001",
              },
            ]}
          />
        </Box>
      ),
    },
    error: { notApplicable: "CriteriaCard has no error prop; show LoadErrorAlert instead." },
    locked: { notApplicable: "CriteriaCard is read-only reference text." },
    focusHover: { notApplicable: "CriteriaCard contains no interactive controls." },
    signature: { notApplicable: "CriteriaCard does not initiate signing." },
  },
};

export const resultSectionEntry: GalleryComponentEntry = {
  id: "result-section",
  name: "ResultSection",
  source: "src/components/lab/ResultSection.tsx",
  summary: "Numbered card wrapper for one step of a workflow sequence, with optional StatusBadge and right-aligned actions.",
  states: {
    empty: {
      render: () => (
        <ResultSection step={1} title={EXAMPLE_LABELS.resultEmptySection}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>{EXAMPLE_LABELS.resultEmptyBody}</Typography>
        </ResultSection>
      ),
    },
    loading: {
      render: () => (
        <ResultSection step={1} title={EXAMPLE_LABELS.resultLoadingSection} status="Waiting">
          <Skeleton variant="rounded" height={48} />
        </ResultSection>
      ),
    },
    populated: {
      render: () => (
        <ResultSection
          step={2}
          title={EXAMPLE_LABELS.resultCompletedStep}
          status="Completed"
          actions={<Button size="small" variant="outlined">{GALLERY_COPY.sampleAction}</Button>}
        >
          <Typography variant="body2">{GALLERY_COPY.dialogBodyText}</Typography>
        </ResultSection>
      ),
    },
    partialOutage: { notApplicable: "ResultSection is a layout container; place PartialOutageBanner inside children when needed." },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 360 }}>
          <ResultSection
            step={3}
            title={EXAMPLE_LABELS.resultOverflowTitle}
            status="PendingReview"
            actions={<Button size="small" variant="outlined">{GALLERY_COPY.sampleAction}</Button>}
          >
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{GALLERY_COPY.dialogOverflowText}</Typography>
          </ResultSection>
        </Box>
      ),
    },
    error: { notApplicable: "ResultSection has no error prop; show LoadErrorAlert inside children." },
    locked: {
      render: () => (
        <ResultSection step={4} title={EXAMPLE_LABELS.resultLockedStep} status="Blocked">
          <GatedAction
            action="complete"
            availability={makeStaticAvailability({ complete: { allowed: false, reason: "Example lock: prior step incomplete." } })}
          >
            <Button size="small" variant="contained">{GALLERY_COPY.gatedRefusedLabel}</Button>
          </GatedAction>
        </ResultSection>
      ),
    },
    focusHover: {
      description: GALLERY_COPY.focusHint,
      render: () => (
        <ResultSection step={1} title={EXAMPLE_LABELS.resultInteractiveStep} actions={<Button size="small" variant="contained">{GALLERY_COPY.sampleAction}</Button>}>
          <Typography variant="body2">{GALLERY_COPY.dialogBodyText}</Typography>
        </ResultSection>
      ),
    },
    signature: { notApplicable: "ResultSection hosts step content only; signing uses SignatureDialog." },
  },
};

export const skeletonsEntry: GalleryComponentEntry = {
  id: "skeletons",
  name: "Skeletons",
  source: "src/components/TableSkeleton.tsx, WorkspaceSkeleton.tsx, DialogBodySkeleton.tsx",
  summary: "Shared loading placeholders preserving final layout shape while data loads.",
  states: {
    empty: { notApplicable: "Skeletons represent loading only; use EmptyState when finished loading with zero rows." },
    loading: {
      render: () => (
        <Stack spacing={3}>
          <Box>
            <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.skeletonTableHeading}</Typography>
            <TableSkeleton rows={3} cols={4} />
          </Box>
          <Box>
            <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.skeletonWorkspaceHeading}</Typography>
            <WorkspaceSkeleton tiles={3} rows={3} />
          </Box>
          <Box>
            <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>{GALLERY_COPY.skeletonDialogHeading}</Typography>
            <DialogBodySkeleton blocks={3} blockHeight={32} />
          </Box>
        </Stack>
      ),
    },
    populated: { notApplicable: "Replaced by real content once data arrives." },
    partialOutage: { notApplicable: "Replaced by PartialOutageBanner plus loaded content when a source fails." },
    overflow: { notApplicable: "Skeleton blocks resize smoothly to fit their container width." },
    error: { notApplicable: "Replaced by LoadErrorAlert if loading fails." },
    locked: { notApplicable: "Skeletons are non-interactive loading placeholders." },
    focusHover: { notApplicable: "Skeletons are non-interactive and not focusable." },
    signature: { notApplicable: "Skeletons do not initiate signing." },
  },
};
