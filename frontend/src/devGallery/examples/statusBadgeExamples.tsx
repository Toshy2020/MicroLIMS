import { Box, Skeleton, Stack, Typography } from "@mui/material";
import {
  CategoryBadge,
  CauseBadge,
  MetaBadge,
  StatusBadge,
  ToneBadge,
} from "../../components/StatusBadge";
import { STATUS_TONE } from "../../theme/statusTokens";
import { EXAMPLE_LABELS, GALLERY_COPY } from "../galleryCopy";
import { ALL_STATUS_TONES, EXAMPLE_CATEGORIES_BADGE } from "../galleryData";
import type { GalleryComponentEntry } from "../types";

const ALL_STATUS_KEYS = Object.keys(STATUS_TONE);

export const statusBadgeEntry: GalleryComponentEntry = {
  id: "status-badge",
  name: "StatusBadge",
  source: "src/components/StatusBadge.tsx, src/theme/statusTokens.ts",
  summary:
    "Every registered STATUS_TONE key, all 8 semantic tones, badge helpers (ToneBadge, MetaBadge, CauseBadge, CategoryBadge), and unknown-status fallback.",
  states: {
    empty: {
      notApplicable:
        "StatusBadge always displays a status value passed to it; omit the badge when no status exists.",
    },
    loading: { render: () => <Skeleton variant="rounded" width={92} height={24} /> },
    populated: {
      render: () => (
        <Stack spacing={2}>
          <Box>
            <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>
              {GALLERY_COPY.allTonesHeading}
            </Typography>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
              {ALL_STATUS_TONES.map((tone) => (
                <ToneBadge key={tone} tone={tone} label={tone} />
              ))}
            </Stack>
          </Box>
          <Box>
            <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>
              {`${GALLERY_COPY.allStatusesHeading} (${ALL_STATUS_KEYS.length})`}
            </Typography>
            <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
              {ALL_STATUS_KEYS.map((status) => (
                <StatusBadge key={status} status={status} />
              ))}
            </Stack>
          </Box>
          <Box>
            <Typography variant="caption" component="div" sx={{ color: "text.secondary", mb: 0.75 }}>
              {GALLERY_COPY.badgeVariantsHeading}
            </Typography>
            <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
              <MetaBadge label={EXAMPLE_LABELS.exampleMeta} />
              <MetaBadge label={EXAMPLE_LABELS.exampleLockedMeta} locked />
              <CauseBadge label={EXAMPLE_LABELS.exampleCause} />
              {EXAMPLE_CATEGORIES_BADGE.map((cat) => (
                <CategoryBadge key={cat} category={cat} />
              ))}
              <StatusBadge status="UnregisteredExampleStatus" />
            </Stack>
          </Box>
        </Stack>
      ),
    },
    partialOutage: {
      notApplicable: "StatusBadge is a pure display pill and does not fetch multiple sources.",
    },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 220 }}>
          <StatusBadge status="UnknownStatusWithAnExtremelyLongUnbrokenLabelForWrappingCheck_EXAMPLE" />
        </Box>
      ),
    },
    error: {
      notApplicable:
        "StatusBadge renders an error-tone pill for server error statuses (see Populated); it has no error state of its own.",
    },
    locked: { render: () => <MetaBadge label={EXAMPLE_LABELS.lockedExample} locked /> },
    focusHover: {
      notApplicable:
        "StatusBadge is non-interactive text with a decorative icon; it is not focusable.",
    },
    signature: { notApplicable: "StatusBadge does not trigger confirmation or signing." },
  },
};
