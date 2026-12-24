import { useState } from "react";
import { Box, Button, Menu, Stack, Typography } from "@mui/material";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import { GatedAction } from "../../components/GatedAction";
import { GatedMenuItem } from "../../components/GatedMenuItem";
import { GALLERY_COPY } from "../galleryCopy";
import { makeStaticAvailability } from "../galleryData";
import type { GalleryComponentEntry } from "../types";

function GatedMenuDemo() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const availability = makeStaticAvailability({
    view: { allowed: true },
    approve: { allowed: false, reason: "Example lock reason: requires prior review completion." },
  });

  return (
    <Stack direction="row" spacing={2} sx={{ alignItems: "center", flexWrap: "wrap" }}>
      <Button variant="outlined" onClick={(e) => setAnchor(e.currentTarget)}>
        {GALLERY_COPY.gatedMenuOpenLabel}
      </Button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        <GatedMenuItem
          action="view"
          availability={availability}
          icon={<VisibilityOutlinedIcon fontSize="small" />}
          label={GALLERY_COPY.gatedMenuAllowed}
          onSelect={() => {
            setNote("view selected (preview only)");
            setAnchor(null);
          }}
        />
        <GatedMenuItem
          action="approve"
          availability={availability}
          icon={<CheckCircleOutlinedIcon fontSize="small" />}
          label={GALLERY_COPY.gatedMenuRefused}
          onSelect={() => setNote("should not trigger")}
        />
      </Menu>
      {note && <Typography variant="caption" sx={{ color: "text.secondary" }}>{note}</Typography>}
    </Stack>
  );
}

export const gatedActionEntry: GalleryComponentEntry = {
  id: "gated-action-menu-item",
  name: "GatedAction / GatedMenuItem",
  source: "src/components/GatedAction.tsx, src/components/GatedMenuItem.tsx",
  summary:
    "Keeps refused buttons and menu items focusable (aria-disabled) with the server's reason visibly linked via aria-describedby.",
  states: {
    empty: { notApplicable: "GatedAction wraps an action button; omit when no action exists." },
    loading: {
      description:
        "While availability is loading/unknown, the button stays usable and the server decides on click.",
      render: () => (
        <GatedAction action="approve" availability={makeStaticAvailability({}, { loading: true })}>
          <Button variant="contained">{GALLERY_COPY.gatedAllowedLabel}</Button>
        </GatedAction>
      ),
    },
    populated: {
      render: () => (
        <GatedAction
          action="approve"
          availability={makeStaticAvailability({ approve: { allowed: true } })}
        >
          <Button variant="contained">{GALLERY_COPY.gatedAllowedLabel}</Button>
        </GatedAction>
      ),
    },
    partialOutage: {
      description:
        "When reasons fail to load, the button remains usable and AvailabilityFailedNotice appears.",
      render: () => (
        <GatedAction action="approve" availability={makeStaticAvailability({}, { failed: true })}>
          <Button variant="outlined">{GALLERY_COPY.gatedFailedLabel}</Button>
        </GatedAction>
      ),
    },
    overflow: {
      render: () => (
        <Box sx={{ maxWidth: 320 }}>
          <GatedAction
            action="approve"
            availability={makeStaticAvailability({
              approve: { allowed: false, reason: GALLERY_COPY.dialogOverflowText },
            })}
          >
            <Button variant="contained">{GALLERY_COPY.gatedRefusedLabel}</Button>
          </GatedAction>
        </Box>
      ),
    },
    error: {
      render: () => (
        <GatedAction action="approve" availability={makeStaticAvailability({}, { failed: true })}>
          <Button variant="outlined">{GALLERY_COPY.gatedFailedLabel}</Button>
        </GatedAction>
      ),
    },
    locked: {
      render: () => (
        <Stack spacing={2} sx={{ alignItems: "flex-start" }}>
          <GatedAction
            action="approve"
            availability={makeStaticAvailability({
              approve: { allowed: false, reason: "Example lock reason: another actor must review first." },
            })}
          >
            <Button variant="contained">{GALLERY_COPY.gatedRefusedLabel}</Button>
          </GatedAction>
          <GatedAction
            action="approve"
            reasonPlacement="inline"
            availability={makeStaticAvailability({
              approve: { allowed: false, reason: "Example inline lock reason." },
            })}
          >
            <Button variant="outlined">{GALLERY_COPY.gatedInlineLabel}</Button>
          </GatedAction>
          <GatedMenuDemo />
        </Stack>
      ),
    },
    focusHover: {
      description:
        "Refused controls remain keyboard-focusable via aria-disabled so users can reach their reason.",
      render: () => (
        <GatedAction
          action="approve"
          availability={makeStaticAvailability({
            approve: { allowed: false, reason: "Example focusable gated reason." },
          })}
        >
          <Button variant="contained">{GALLERY_COPY.gatedRefusedLabel}</Button>
        </GatedAction>
      ),
    },
    signature: { notApplicable: "GatedAction controls availability only; signing uses SignatureDialog." },
  },
};
