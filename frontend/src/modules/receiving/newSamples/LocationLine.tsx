import { useState } from "react";
import { Box, Button, Checkbox, FormControlLabel, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { LocationChooser } from "./LocationChooser";
import { choiceQuery, type LocationKind } from "./locations";
import type { SampleRow } from "./model";
import { errorId, SampleField } from "./SampleField";
import type { NewSamples } from "./useNewSamples";

interface Props {
  state: NewSamples;
  row: SampleRow;
  number: number;
  kind: LocationKind;
  error?: string;
  compact: boolean;
}

// The one line of a sample that says where it was taken: chosen now, or left for "Prepare".
export function LocationLine({ state, row, number, kind, error, compact }: Props) {
  const { t } = useTranslation("receiving");
  const [open, setOpen] = useState(false);
  const { choice, chooseLater } = row;
  const query = choiceQuery(kind, row, state.labMode);
  const hintId = `locations-hint-${row.id}`;
  const described = [error ? errorId(row.id, "preparation") : null, query ? null : hintId].filter(Boolean).join(" ") || undefined;
  const summary = choice
    ? [
        t(`newSamples.locations.${kind}.chosen`, { count: choice.ids.length, offered: choice.offered }),
        choice.tests.join(", "),
        choice.occurrences.length ? t("newSamples.locations.planned", { count: choice.occurrences.length }) : ""
      ].filter(Boolean).join(" · ")
    : t(`newSamples.locations.${kind}.none`);
  const status = chooseLater
    ? t("newSamples.locations.savedLater")
    : choice
      ? t("newSamples.locations.savedReady")
      : t("newSamples.locations.chooseOrLater");

  return (
    <SampleField rowId={row.id} control="preparation" caption={t("newSamples.locations.label")} hideCaption error={error}>
      <Box sx={{ border: "1px solid", borderColor: error ? "error.main" : "divider", borderRadius: 1, px: 1, py: compact ? 0.25 : 0.75 }}>
        <Box sx={{ display: "flex", alignItems: "center", columnGap: 1.5, flexWrap: "wrap" }}>
          <Typography variant="body2" sx={{ fontWeight: choice ? 600 : 400, overflowWrap: "anywhere" }}>{summary}</Typography>
          <Button size="small" variant="outlined" disabled={!query || state.saving} aria-describedby={described}
            aria-label={t(`newSamples.locations.${kind}.${choice ? "changeFor" : "chooseFor"}`, { number })}
            onClick={() => setOpen(true)}>
            {t(`newSamples.locations.${kind}.${choice ? "change" : "choose"}`)}
          </Button>
          <FormControlLabel sx={{ m: 0 }} disabled={state.saving} label={<Typography variant="body2">{t("newSamples.locations.later")}</Typography>}
            control={
              <Checkbox size="small" checked={Boolean(chooseLater)} onChange={(e) => state.chooseLater(row.id, e.target.checked)}
                slotProps={{ input: { "aria-label": t("newSamples.locations.laterFor", { number }) } }} />
            }
          />
          {row.undoChoice && (
            <Button size="small" disabled={state.saving} onClick={() => state.undoChooseLater(row.id)}
              aria-label={t("newSamples.locations.undoFor", { number })}>
              {t("newSamples.undo")}
            </Button>
          )}
        </Box>
        {!query && (
          <Typography id={hintId} variant="caption" sx={{ display: "block", color: "text.secondary" }}>
            {t(`newSamples.locations.${kind}.first`)}
          </Typography>
        )}
        <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>{status}</Typography>
        {choice && !compact && (
          <Typography variant="caption" sx={{ display: "block", color: "text.secondary", overflowWrap: "anywhere" }}>
            {choice.names.join(", ")}
          </Typography>
        )}
        {choice && choice.occurrences.length > 0 && (
          <Typography variant="caption" sx={{ display: "block", overflowWrap: "anywhere" }}>
            {t("newSamples.locations.plannedNames", { names: choice.occurrences.map((o) => o.label).join(", ") })}
          </Typography>
        )}
        {row.choiceCleared && !choice && !chooseLater && (
          <Typography role="status" variant="caption" sx={{ display: "block", color: "warning.main", fontWeight: 600 }}>
            {t(`newSamples.locations.cleared.${row.choiceCleared}`)}
          </Typography>
        )}
        {Boolean(row.choiceRemoved?.length) && (
          <Typography role="status" variant="caption" sx={{ display: "block", color: "warning.main", fontWeight: 600 }}>
            {t("newSamples.locations.removed", { names: row.choiceRemoved?.join(", ") })}
          </Typography>
        )}
      </Box>
      {open && query && (
        <LocationChooser state={state} row={row} number={number} kind={kind} query={query} onClose={() => setOpen(false)} />
      )}
    </SampleField>
  );
}
