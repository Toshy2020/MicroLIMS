import type { GalleryComponentEntry } from "./types";
import { labPageEntry, recordHeaderEntry } from "./examples/layoutExamples";
import { statusBadgeEntry } from "./examples/statusBadgeExamples";
import { filterBarEntry, kpiStripEntry, summaryTilesEntry } from "./examples/metricsAndFilterExamples";
import { registerTableEntry } from "./examples/registerTableExamples";
import { detailTableEntry, trendTableEntry } from "./examples/detailAndTrendExamples";
import {
  emptyStateEntry,
  loadErrorAlertEntry,
  partialOutageBannerEntry,
  recordChangedBannerEntry,
  verdictBannerEntry,
} from "./examples/feedbackExamples";
import {
  criteriaCardEntry,
  resultSectionEntry,
  skeletonsEntry,
} from "./examples/workflowAndSkeletonExamples";
import { gatedActionEntry } from "./examples/gatedActionExamples";
import {
  appDialogEntry,
  confirmationDialogEntry,
  formDialogEntry,
  signatureDialogEntry,
} from "./examples/dialogExamples";

export const GALLERY_MATRIX: GalleryComponentEntry[] = [
  labPageEntry,
  recordHeaderEntry,
  statusBadgeEntry,
  kpiStripEntry,
  summaryTilesEntry,
  filterBarEntry,
  registerTableEntry,
  detailTableEntry,
  trendTableEntry,
  emptyStateEntry,
  loadErrorAlertEntry,
  partialOutageBannerEntry,
  verdictBannerEntry,
  criteriaCardEntry,
  resultSectionEntry,
  skeletonsEntry,
  gatedActionEntry,
  recordChangedBannerEntry,
  appDialogEntry,
  formDialogEntry,
  confirmationDialogEntry,
  signatureDialogEntry,
];
