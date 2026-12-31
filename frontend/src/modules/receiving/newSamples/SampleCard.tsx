import { useState } from "react";
import { Box, Button, Chip, IconButton, Typography, type SxProps, type Theme } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useTranslation } from "../../../i18n";
import { effective, type SampleRow, type SharedKey } from "./model";
import { missingFields, type Problems } from "./checks";
import { locationKind } from "./locations";
import { LocationLine } from "./LocationLine";
import { controlOf, fieldLabel } from "./fieldNames";
import { errorId, SampleField } from "./SampleField";
import { SampleControl } from "./SampleControls";
import { SharedControl } from "./SharedControls";
import { cellTemplate, gridColumn, type SampleLayout } from "./layout";
import { useSharedText } from "./useSharedText";
import type { NewSamples } from "./useNewSamples";

interface Props {
  state: NewSamples;
  row: SampleRow;
  number: number;
  layout: SampleLayout;
  compact: boolean;
  phone: boolean;
}

// The number column, the gap after it and the remove button: the column head repeats them.
export const CARD = { number: 60, gap: 1, remove: 28 };

// Compact rows: fields about 34px high, so that a sample takes two short lines.
const COMPACT_FIELDS: SxProps<Theme> = {
  "& .MuiInputBase-root": { minHeight: 34 },
  "& .MuiOutlinedInput-input, & .MuiSelect-select": { py: "5px" },
  "& .MuiAutocomplete-inputRoot": { py: "0 !important" },
  "& .MuiPickersInputBase-root": { height: 34 },
  "& .MuiPickersSectionList-root": { py: "5px" }
};

// Beside each other on a wide screen the two dates keep their full text in a narrow column.
const DATE_FIELDS: SxProps<Theme> = {
  "& .MuiInputBase-root, & .MuiPickersInputBase-root": { fontSize: "0.875rem" },
  "& .MuiOutlinedInput-input": { px: 1 },
  "& .MuiPickersInputBase-root": { pl: 1, pr: 1 },
  "& .MuiInputAdornment-root": { ml: 0 },
  "& .MuiInputAdornment-root .MuiIconButton-root": { p: "4px" }
};

export function SampleCard({ state, row, number, layout, compact, phone }: Props) {
  const { t } = useTranslation("receiving");
  const sharedText = useSharedText(state);
  const [openOwn, setOpenOwn] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  const problems: Problems = state.problemsOf(row);
  const missing = Object.keys(missingFields(row, state.context)).length;
  const toFix = Object.keys(problems).length;
  const complete = missing === 0 && toFix === 0;
  const status = state.attempted && toFix
    ? t("newSamples.status.toFix", { count: toFix })
    : missing
      ? t("newSamples.status.missing", { count: missing })
      : toFix
        ? t("newSamples.status.toFix", { count: toFix })
        : t("newSamples.status.complete");
  const tone = complete ? "success.main" : state.attempted || toFix ? "error.main" : "warning.main";
  // A phone folds a finished sample to what will be recorded.
  const folded = phone && complete && !unfolded && row.id !== state.lastRowId;
  const own = state.sharedKeys.filter((key) => row.own[key] !== undefined);
  // Opened by the user, or because one of the sample's own values is refused.
  const showOwn = openOwn || Boolean(row.sampledAtIncomplete) || own.some((key) => problems[key]);
  const sharedErrors = state.sharedKeys.filter((key) => problems[key]);
  const values = effective(row, state.shared);
  const kind = locationKind(state.category);

  const chips = own.map((key) => (
    <Chip key={key} size="small" label={t("newSamples.ownValue", { field: fieldLabel(key, t), value: sharedText.valueText(key, values[key]) })} />
  ));
  const change = (
    <Button size="small" data-change={row.id} disabled={state.saving} aria-expanded={showOwn}
      aria-label={t("newSamples.changeForSample", { number })}
      sx={{ minHeight: 24, textDecoration: "underline", flexShrink: 0 }}
      onClick={() => setOpenOwn(!showOwn)}>
      {compact ? t("newSamples.changeShort") : t("newSamples.changeForThis")}
    </Button>
  );
  const remove = (
    <IconButton size="small" disabled={state.rows.length === 1 || state.saving} onClick={() => state.remove(row.id)}
      aria-label={state.rows.length === 1 ? t("grid.minOneRow") : t("newSamples.removeSample", { number })}>
      <CloseIcon fontSize="small" />
    </IconButton>
  );
  const heading = (
    <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.4, fontVariantNumeric: "tabular-nums" }}>{number}</Typography>
  );
  const statusText = (
    <Typography variant="caption" sx={{ display: "block", lineHeight: 1.4, color: tone, fontWeight: 600 }}>{status}</Typography>
  );

  return (
    <Box
      component="section"
      role="group"
      aria-label={t("newSamples.group", { number, total: state.rows.length, status })}
      data-sample={row.id}
      sx={[
        {
          display: "flex", flexDirection: phone ? "column" : "row", gap: CARD.gap, border: "1px solid",
          borderColor: "divider", borderRadius: 1.5, px: compact ? 0.75 : 1.5, py: compact ? 0.5 : 1.25, bgcolor: "background.paper"
        },
        ...(phone ? [] : [DATE_FIELDS as object]),
        ...(compact ? [COMPACT_FIELDS as object] : [])
      ]}
    >
      {phone ? (
        // On a phone the number and status stand above the fields, which then take the full width.
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          {heading}
          {statusText}
          <Box sx={{ flex: 1 }} />
          {!folded && remove}
        </Box>
      ) : (
        <Box sx={{ width: CARD.number, flexShrink: 0 }}>
          {heading}
          {statusText}
        </Box>
      )}

      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: compact ? 0.5 : 1 }}>
        {folded ? (
          <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, alignItems: "center" }}>
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{sharedText.sampleSummary(row)}</Typography>
            <Button size="small" onClick={() => setUnfolded(true)} aria-label={t("newSamples.editSample", { number })}>
              {t("newSamples.edit")}
            </Button>
          </Box>
        ) : (
          <>
            <Box sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "repeat(auto-fill, minmax(200px, 1fr))", lg: layout.columns.join(" ") },
              columnGap: 1, rowGap: compact ? 0.5 : 1, alignItems: "start"
            }}>
              {layout.lines.flatMap((line, lineIndex) =>
                line.map((cell) => (
                  <Box key={cell.controls[0]} sx={{
                    gridColumn: { lg: gridColumn(cell) }, gridRow: { lg: lineIndex + 1 }, minWidth: 0,
                    ...(cell.controls.length > 1
                      ? { display: "grid", gridTemplateColumns: { xs: "1fr", md: cellTemplate(cell) }, gap: 1, alignItems: "start" }
                      : {})
                  }}>
                    {cell.controls.map((control) => (
                      <SampleControl key={control} state={state} row={row} number={number} control={control}
                        problems={problems} hideCaption={compact} clearableDates={phone} />
                    ))}
                  </Box>
                ))
              )}
              {compact && (
                <Box sx={{
                  gridColumn: { lg: `${layout.own.start} / -1` }, gridRow: { lg: layout.own.line + 1 },
                  display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap", minHeight: 34
                }}>
                  {chips}
                  {change}
                </Box>
              )}
            </Box>

            {kind && (
              <LocationLine state={state} row={row} number={number} kind={kind} compact={compact}
                error={problems.preparation ?? problems.monitoringOccurrenceIds} />
            )}

            {!compact && (
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", borderTop: "1px dashed", borderColor: "divider", pt: 0.5 }}>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {sharedText.sharedLine(state.sharedKeys.filter((key) => row.own[key] === undefined))}
                </Typography>
                {chips}
                <Box sx={{ flex: 1 }} />
                {change}
              </Box>
            )}

            {sharedErrors.filter(() => !showOwn).map((key: SharedKey) => (
              <Typography key={key} variant="caption" sx={{ color: "error.main" }}>
                {fieldLabel(key, t)}: {problems[key]}
              </Typography>
            ))}

            {showOwn && (
              <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(3, minmax(0, 1fr))" }, gap: 1 }}>
                {state.sharedKeys.map((key) => (
                  <SampleField key={key} rowId={row.id} control={key} caption={fieldLabel(key, t)} error={problems[key]}>
                    <SharedControl field={key} value={values[key]} master={state.master} disabled={state.saving}
                      name={t("newSamples.fieldName", { field: fieldLabel(key, t), number })}
                      error={!!problems[key]} describedBy={problems[key] ? errorId(row.id, key) : undefined}
                      onChange={(value) => state.setOwn(row.id, key, value)}
                      onIncomplete={(sampledAtIncomplete) => state.update(row.id, { sampledAtIncomplete })} />
                    {row.own[key] !== undefined && (
                      <Button size="small" onClick={() => {
                        state.setOwn(row.id, key, undefined);
                        if (key === "sampledAt") state.update(row.id, { sampledAtIncomplete: false });
                      }}
                        aria-label={t("newSamples.useSharedFor", { field: fieldLabel(key, t), number })}>
                        {t("newSamples.useShared")}
                      </Button>
                    )}
                  </SampleField>
                ))}
              </Box>
            )}
            {Object.entries(problems)
              .filter(([field]) => controlOf(field) === "_row" || field === "labSectionId")
              .map(([field, message]) => (
                <Typography key={field} variant="caption" sx={{ color: "error.main" }}>{message}</Typography>
              ))}
          </>
        )}
      </Box>

      {!phone && !folded && <Box sx={{ width: CARD.remove, flexShrink: 0, alignSelf: "center" }}>{remove}</Box>}
      {!phone && folded && <Box sx={{ width: CARD.remove, flexShrink: 0 }} />}
    </Box>
  );
}
