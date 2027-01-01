import { useRef, useState, type MouseEvent } from "react";
import { Box, Button, ListItemText, Menu, MenuItem, Stack, type ButtonProps } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { Link as RouterLink } from "react-router-dom";
import { PrintLabelButton } from "../../../../components/labels/PrintLabelButton";
import type { ActionAvailability } from "../../../../hooks/useActionAvailability";
import { useTranslation } from "../../../../i18n";
import type { MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";

interface Props {
  lot: MediaLot;
  // The name printed on the label.
  displayName: string;
  phone: boolean;
  awaitingDecision: boolean;
  availability: ActionAvailability;
  canRelease: boolean;
  // The id of the one place on the page that says why a decision is refused.
  reasonId: string;
  onDecide: (approved: boolean) => void;
  onOutOfStock: () => void;
}

// The header buttons of a media lot. Release and reject follow the same server answer (media.release): off while
// it is being read; refused, they stay focusable and point at the reason shown once on the page; when the check
// itself failed they work as before and the server decides.
export function MediaLotHeaderActions({
  lot, displayName, phone, awaitingDecision, availability, canRelease, reasonId, onDecide, onOutOfStock
}: Props) {
  const { t } = useTranslation("labConfig");
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);

  const answer = awaitingDecision ? availability.get("media.release") : null;
  const refused = answer !== null && !answer.allowed;
  const showReject = canRelease || !availability.failed;
  // The server allows "out of stock" for a released, active lot, also when its expiry date has passed.
  const canMarkOutOfStock = lot.isReleasedForUse && lot.status === "Active";
  const reportPath = `/media/${lot.id}/report`;
  const target = { entityType: "MediaLot" as const, entityId: lot.id, code: lot.lotNumber, displayName };

  const decisionButton = (approved: boolean, props: ButtonProps, label: string) => (
    <Button
      {...props}
      disabled={availability.loading}
      aria-disabled={refused || undefined}
      aria-describedby={refused ? reasonId : undefined}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        if (!refused) onDecide(approved);
      }}
      sx={{ fontWeight: 700, ...(phone ? { minHeight: 44 } : {}), ...(refused ? { opacity: 0.65, cursor: "not-allowed" } : {}) }}
    >
      {label}
    </Button>
  );

  const release = decisionButton(true, { variant: "contained", color: "primary", fullWidth: phone }, t("media.lotRecord.actions.releaseLot"));

  if (!phone) {
    return (
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
        {awaitingDecision && release}
        {awaitingDecision && showReject &&
          decisionButton(false, { variant: "outlined", color: "error" }, t("media.lotRecord.actions.rejectLot"))}
        {canMarkOutOfStock && (
          <Button variant="outlined" color="warning" onClick={onOutOfStock}>
            {t("media.lotRecord.actions.markOutOfStock")}
          </Button>
        )}
        <PrintLabelButton target={target} />
        <Button component={RouterLink} to={reportPath} target="_blank" rel="noopener" variant="outlined">
          {t("media.lotRecord.actions.lotRecord")}
        </Button>
      </Stack>
    );
  }

  const closeMenu = () => setMoreAnchor(null);

  return (
    <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {awaitingDecision ? release : (
          <Button fullWidth variant="outlined" component={RouterLink} to={reportPath} target="_blank" rel="noopener" sx={{ minHeight: 44, fontWeight: 600 }}>
            {t("media.lotRecord.actions.lotRecord")}
          </Button>
        )}
      </Box>
      <Button ref={moreRef} variant="outlined" onClick={(e) => setMoreAnchor(e.currentTarget)} startIcon={<MoreVertIcon />} sx={{ minHeight: 44, whiteSpace: "nowrap", flexShrink: 0 }}>
        {t("media.lotRecord.actions.more")}
      </Button>
      <Box sx={{ "& button": { minHeight: 44 } }}>
        <PrintLabelButton target={target} />
      </Box>
      <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => { closeMenu(); moreRef.current?.focus(); }}>
        {awaitingDecision && showReject && (
          <MenuItem
            disabled={availability.loading}
            aria-disabled={refused || availability.loading || undefined}
            sx={refused ? { cursor: "not-allowed", whiteSpace: "normal", maxWidth: 320 } : undefined}
            onClick={() => {
              if (refused) return;
              closeMenu();
              onDecide(false);
            }}
          >
            <ListItemText primary={t("media.lotRecord.actions.rejectLot")} secondary={refused ? answer.reason : undefined} />
          </MenuItem>
        )}
        {canMarkOutOfStock && (
          <MenuItem onClick={() => { closeMenu(); onOutOfStock(); }}>
            {t("media.lotRecord.actions.markOutOfStock")}
          </MenuItem>
        )}
        <MenuItem component="a" href={reportPath} target="_blank" rel="noopener" onClick={closeMenu}>
          {t("media.lotRecord.actions.lotRecord")}
        </MenuItem>
      </Menu>
    </Stack>
  );
}
