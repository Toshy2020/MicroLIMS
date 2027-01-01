import { useState } from "react";
import { Alert, AlertTitle, Box, Button, Link } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { controlOf, fieldLabel } from "./fieldNames";
import { focusField } from "./SampleField";
import { SHARED_ROW } from "./SharedBox";
import type { NewSamples } from "./useNewSamples";
import type { SharedKey } from "./model";

const SHOWN = 5;

// Shown after Save only: nothing was recorded, and where to correct it.
export function ErrorSummary({ state, onReveal }: { state: NewSamples; onReveal: (rowId: string) => void }) {
  const { t } = useTranslation("receiving");
  // Many problems would push the samples off the screen: five, then the rest on request.
  const [all, setAll] = useState(false);
  const { summaryNonce } = state;

  if (!summaryNonce) return null;
  const lines = state.attempted
    ? state.rows.flatMap((row, index) =>
        Object.entries(state.problemsOf(row)).map(([field, message]) => ({ row, index, field, message }))
      )
    : [];
  if (!lines.length && !state.requestError) return null;
  const rowCount = new Set(lines.map((l) => l.row.id)).size;

  const go = (rowId: string, field: string) => {
    onReveal(rowId);
    const control = controlOf(field);
    // After the folded sample has opened.
    setTimeout(() => {
      if (focusField(rowId, control)) return;
      if (focusField(SHARED_ROW, control as SharedKey)) return;
      document.querySelector<HTMLElement>(`[data-change="${rowId}"]`)?.focus();
    }, 0);
  };

  return (
    <Alert severity="error" tabIndex={-1} data-save-message="summary">
      <AlertTitle>
        {state.unconfirmed
          ? t("newSamples.summary.thisSave")
          : lines.length
          ? t("newSamples.summary.title", {
              problems: t("newSample.problem", { count: lines.length }),
              samples: t("newSamples.sampleCount", { count: rowCount })
            })
          : t("newSamples.summary.nothing")}
      </AlertTitle>
      {state.requestError && <Box sx={{ whiteSpace: "pre-line" }}>{state.requestError}</Box>}
      {(all ? lines : lines.slice(0, SHOWN)).map((line) => (
        <Box key={`${line.row.id}-${line.field}`}>
          <Link component="button" type="button" color="inherit" sx={{ textAlign: "start", minHeight: 24 }}
            onClick={() => go(line.row.id, line.field)}>
            {t("newSamples.summary.line", { number: line.index + 1, field: fieldLabel(controlOf(line.field), t), message: line.message })}
          </Link>
        </Box>
      ))}
      {lines.length > SHOWN && (
        <Button size="small" color="inherit" aria-expanded={all} onClick={() => setAll(!all)} sx={{ minHeight: 24, textDecoration: "underline" }}>
          {all ? t("newSamples.summary.fewer") : t("newSamples.summary.showAll", { count: lines.length })}
        </Button>
      )}
    </Alert>
  );
}
