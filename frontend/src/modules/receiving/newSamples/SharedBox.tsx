import { Box, Paper, Typography, useTheme } from "@mui/material";
import { LastChoiceField } from "../../../components/entry/LastChoiceField";
import { useTranslation } from "../../../i18n";
import { errorId, SampleField } from "./SampleField";
import { SharedControl } from "./SharedControls";
import { fieldLabel } from "./fieldNames";
import type { NewSamples } from "./useNewSamples";
import type { SharedKey } from "./model";

export const SHARED_ROW = "shared";

export function SharedBox({ state }: { state: NewSamples }) {
  const { t } = useTranslation("receiving");
  const theme = useTheme();
  const { category, labMode, shared, lastEntry } = state;

  // A shared field is red when a sample that uses it is refused for it.
  const errorOf = (key: SharedKey) =>
    state.rows.filter((r) => r.own[key] === undefined).map((r) => state.problemsOf(r)[key]).find(Boolean);

  return (
    <Paper component="section" variant="outlined" aria-labelledby="shared-title"
      sx={{ p: 1.5, bgcolor: theme.custom.status.purple.bg, borderColor: theme.custom.status.purple.border, borderInlineStart: "4px solid", borderInlineStartColor: "primary.main" }}>
      <Box sx={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 1.5, mb: 0.75 }}>
        <Typography id="shared-title" component="h2" variant="subtitle1" sx={{ fontWeight: 700 }}>{t("newSamples.shared.title")}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("newSamples.shared.help")}</Typography>
        {labMode.kind === "fixed" && (
          <Typography variant="body2" sx={{ fontWeight: 600, marginInlineStart: "auto" }}>{t("newSamples.shared.laboratory", { name: labMode.name })}</Typography>
        )}
      </Box>
      {/* The fields keep the plain paper behind them on the tinted box. */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(3, minmax(0, 1fr))" }, gap: 1.5, alignItems: "start", "& .MuiInputBase-root, & .MuiPickersInputBase-root": { bgcolor: "background.paper" } }}>
        {state.sharedKeys.map((key) => {
          const error = errorOf(key);
          const caption = fieldLabel(key, t);
          return (
            <SampleField key={key} rowId={SHARED_ROW} control={key} caption={caption} error={error}
              required={key === "causeOfTestingId" || key === "sampledBy"}
              hint={key === "sampledAt" ? t("newSamples.shared.sampledAtHint") : undefined}>
              <LastChoiceField kind="field" framed={false} isDefault={lastEntry[key] !== undefined && lastEntry[key] === shared[key]}>
                <SharedControl field={key} value={shared[key]} master={state.master} disabled={state.saving}
                  name={t("newSamples.shared.fieldName", { field: caption })}
                  error={!!error} describedBy={error ? errorId(SHARED_ROW, key) : undefined}
                  onChange={(value) => state.changeShared(key, value)}
                  onCommit={(value) => state.commitShared(key, value)}
                  onIncomplete={state.setSampledAtIncomplete} />
              </LastChoiceField>
            </SampleField>
          );
        })}
      </Box>
      {(category === "water" || category === "em" || category === "ac") && (
        <Typography variant="body2" sx={{ mt: 1, color: "text.secondary" }}>
          {category === "em" ? t("grid.prepNoticeEm") : category === "ac" ? t("grid.prepNoticeAc") : t("grid.prepNoticeWater")}
        </Typography>
      )}
    </Paper>
  );
}
