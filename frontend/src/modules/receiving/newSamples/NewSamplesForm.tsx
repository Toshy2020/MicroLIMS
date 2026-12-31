import { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import {
  Alert, Box, Breadcrumbs, Button, CircularProgress, Link, ToggleButton, ToggleButtonGroup, TextField, MenuItem, Typography, useMediaQuery, useTheme,
  type SxProps, type Theme
} from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import AddIcon from "@mui/icons-material/Add";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CheckIcon from "@mui/icons-material/Check";
import { DirectionalIcon } from "../../../components/DirectionalIcon";
import { DraftGuard } from "../../../components/DraftGuard";
import { DraftRestoreNotice } from "../../../components/bench/DraftRestoreNotice";
import { PageHeader } from "../../../components/PageHeader";
import { useBreadcrumb } from "../../../components/breadcrumbContext";
import { useTranslation } from "../../../i18n";
import type { SampleCategoryKey } from "../types/receivingTypes";
import { missingFields } from "./checks";
import { controlOf, fieldLabel } from "./fieldNames";
import { MAX_RECEIVE_ROWS, type LabMode } from "./model";
import { locationKind } from "./locations";
import { cellTemplate, gridColumn, sampleLayout } from "./layout";
import { CheckAndSaveDialog, ResendDialog, SharedChangeDialog, TypeChangeDialog } from "./Dialogs";
import { ErrorSummary } from "./ErrorSummary";
import { revealMessage } from "./revealMessage";
import { PasteDialog } from "./PasteDialog";
import { CARD, SampleCard } from "./SampleCard";
import { focusField } from "./SampleField";
import { SavedCertificates } from "./SavedCertificates";
import { SharedBox, SHARED_ROW } from "./SharedBox";
import { useEntryKeys } from "./useEntryKeys";
import { useNewSamples, type SavedSample } from "./useNewSamples";
import { useSharedText } from "./useSharedText";

interface Props {
  category: SampleCategoryKey;
  allowedCategories: SampleCategoryKey[];
  labMode: LabMode;
  // The page Back and the breadcrumb return to.
  originName: string;
  backPath: string;
  onBack: () => void;
  onType: (category: SampleCategoryKey) => void;
  // Everything on the page is recorded; next is the type to open when the user was changing type.
  onFinished: (samples: SavedSample[], next: SampleCategoryKey | null) => void;
}

const pad = (n: number) => String(n).padStart(2, "0");

// The columns marked * in the column head, as the captions of comfortable rows are.
const REQUIRED = new Set([
  "itemId", "targetSectionIds", "grade", "productionStage", "batchNumber", "controlNumber", "departmentId", "machineId",
  "previousProduct", "techniques", "previousProductBatchNumber"
]);

export function NewSamplesForm({ category, allowedCategories, labMode, originName, backPath, onBack, onType, onFinished }: Props) {
  const { t } = useTranslation("receiving");
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("md"));
  // Compact rows need the width of the column table.
  const narrow = useMediaQuery(theme.breakpoints.down("lg"));
  const state = useNewSamples(category, labMode);
  const { sharedLine } = useSharedText(state);
  const [onlyTodo, setOnlyTodo] = useState(false);
  const [checking, setChecking] = useState(false);
  const [nextType, setNextType] = useState<SampleCategoryKey | null>(null);
  const [sharedOpen, setSharedOpen] = useState(false);
  const saveNext = useRef<SampleCategoryKey | null>(null);
  const addedRow = useRef<string | null>(null);

  const save = () => {
    saveNext.current = null;
    void state.save();
  };
  const keys = useEntryKeys(state, save);
  const compact = !narrow && state.density === "compact";
  const layout = sampleLayout(category, labMode, state.rows, state.items.details, compact);
  const firstField = layout.lines[0][0].controls[0];
  // One trail only: this page draws it, because after a failed certificate it must leave as Done does.
  useBreadcrumb(t("newSamples.title"), false, true);

  // The chosen button is tinted and underlined, so that it does not rely on grey alone.
  const chosen: SxProps<Theme> = {
    "& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": {
      bgcolor: theme.custom.status.purple.bg,
      color: theme.custom.status.purple.text,
      boxShadow: `inset 0 -3px 0 ${theme.palette.primary.main}`
    }
  };
  const todo = state.rows.filter((r) => Object.keys(missingFields(r, state.context)).length || Object.keys(state.problemsOf(r)).length);
  const showFilter = state.rows.length > 1 || todo.length > 0;
  const visible = onlyTodo && showFilter ? state.rows.filter((r) => todo.includes(r) || r.id === keys.activeRow) : state.rows;

  const { done } = state;
  const finishedRef = useRef(onFinished);
  useEffect(() => {
    finishedRef.current = onFinished;
  });
  useEffect(() => {
    if (done) finishedRef.current(done, saveNext.current);
  }, [done]);

  // Focus goes to the first field of a sample the user has just added.
  useEffect(() => {
    const id = addedRow.current;
    if (!id) return;
    addedRow.current = null;
    focusField(id, firstField);
  }, [state.rows, firstField]);

  const reveal = (rowId: string) => {
    if (onlyTodo) setOnlyTodo(false);
    if (rowId !== SHARED_ROW) setSharedOpen(false);
  };

  const nextMissing = () => {
    const from = state.rows.findIndex((r) => r.id === keys.activeRow);
    const ordered = [...state.rows.slice(from + 1), ...state.rows.slice(0, from + 1)];
    const row = ordered.find((r) => todo.includes(r));
    if (!row) return;
    const field = Object.keys({ ...missingFields(row, state.context), ...state.problemsOf(row) })[0];
    const control = controlOf(field);
    if (focusField(row.id, control)) return;
    if ((row.own as Record<string, unknown>)[control] !== undefined) {
      // The sample holds its own value: open that, not the shared one.
      const change = document.querySelector<HTMLElement>(`[data-change="${row.id}"]`);
      if (change?.getAttribute("aria-expanded") === "false") change.click();
      setTimeout(() => focusField(row.id, control), 0);
      return;
    }
    setSharedOpen(true);
    setTimeout(() => focusField(SHARED_ROW, control), 0);
  };

  const askType = (next: SampleCategoryKey) => {
    if (next === category) return;
    if (state.dirty) setNextType(next);
    else onType(next);
  };

  // After a save that recorded nothing, or was not answered, go to the message. Not before the
  // check window is gone, which would otherwise take the focus back to its button.
  const { summaryNonce, unconfirmedNonce } = state;
  const told = useRef({ summary: 0, unknown: 0 });
  useEffect(() => {
    if (checking) return;
    const unknown = unconfirmedNonce !== told.current.unknown;
    const summary = summaryNonce !== told.current.summary;
    told.current = { summary: summaryNonce, unknown: unconfirmedNonce };
    if (unknown) revealMessage("unknown");
    else if (summary) revealMessage("summary");
  }, [checking, summaryNonce, unconfirmedNonce]);

  const phoneSave = () => {
    // A "save first, then change type" that was refused must not change the type after this save.
    saveNext.current = null;
    if (!state.commitPending()) return;
    if (state.readyToSend()) setChecking(true);
    else save();
  };

  const typeLabel = (key: SampleCategoryKey) => t(`categories.${key}.label`);
  // A phone shares its whole width among up to three types; more than three are a list.
  const typePicker = phone && allowedCategories.length > 3 ? (
    <TextField select fullWidth size="small" label={t("newSamples.type")} value={category} disabled={state.saving}
      onChange={(e) => askType(e.target.value as SampleCategoryKey)}>
      {allowedCategories.map((key) => <MenuItem key={key} value={key}>{typeLabel(key)}</MenuItem>)}
    </TextField>
  ) : (
    <ToggleButtonGroup size="small" exclusive fullWidth={phone} value={category} disabled={state.saving} aria-label={t("newSamples.type")}
      onChange={(_, next: SampleCategoryKey | null) => next && askType(next)}
      sx={[phone ? { "& .MuiToggleButton-root": { flex: "1 1 0", minWidth: 0, lineHeight: 1.3 } } : { flexWrap: "wrap" }, chosen as object]}>
      {allowedCategories.map((key) => (
        <ToggleButton key={key} value={key}>{typeLabel(key)}</ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
  const listsFailed = state.lists.failed || state.items.failed;
  const reason = listsFailed ? t("newSamples.lists.saveOff") : state.items.pending ? t("newSamples.lists.itemsLoading") : undefined;
  const count = t("newSamples.sampleCount", { count: state.rows.length });
  const laterCount = state.rows.filter((r) => r.chooseLater && !todo.includes(r)).length;
  // Samples with locations: how many will be ready for testing, left for "Prepare", or still to complete.
  const footerCount = locationKind(category)
    ? `${count} · ${t("newSamples.locations.counts", { ready: state.rows.length - todo.length - laterCount, later: laterCount, open: todo.length })}`
    : count;
  const foldShared = phone && !sharedOpen && Boolean(state.shared.causeOfTestingId && state.shared.sampledBy) && !state.attempted
    // A half typed time stays in front of the user.
    && !state.sampledAtIncomplete;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Box>
        <Breadcrumbs aria-label={t("common:breadcrumb.label")} sx={{ mb: 0.5, fontSize: 13 }}>
          {state.saved ? (
            // The samples are recorded: leaving from here is the same as Done.
            <Link component="button" type="button" onClick={state.finish} disabled={state.saving} sx={{ fontSize: 13, minHeight: 24 }}>
              {originName}
            </Link>
          ) : (
            <Link component={RouterLink} to={backPath} sx={{ fontSize: 13 }}>{originName}</Link>
          )}
          <Typography color="text.primary" aria-current="page" sx={{ fontSize: 13 }}>{t("newSamples.title")}</Typography>
        </Breadcrumbs>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, "& > :last-child": { flex: 1, mb: 0 } }}>
          {!state.saved && (
            <Button onClick={onBack} disabled={state.saving} startIcon={<DirectionalIcon><ArrowBackIcon /></DirectionalIcon>} color="inherit">
              {t("newSample.back")}
            </Button>
          )}
          <PageHeader title={t("newSamples.title")} hideStar>
            {!state.saved && !phone && typePicker}
          </PageHeader>
        </Box>
        {!state.saved && phone && <Box sx={{ mt: 1 }}>{typePicker}</Box>}
      </Box>

      <Box role="status" sx={visuallyHidden}>{state.announcement}</Box>

      {state.saved ? (
        <SavedCertificates state={state} />
      ) : (
        <>
          <DraftRestoreNotice startedAt={state.draft.restoredStartedAt} onRestore={state.restore}
            onDiscard={() => void state.draft.discard()} />

          {listsFailed && (
            <Alert severity="error" action={
              <Button color="inherit" size="small" onClick={() => {
                if (state.lists.failed) state.lists.reload();
                if (state.items.failed) state.items.retry();
              }}>{t("grid.retry")}</Button>
            }>
              {t("newSamples.lists.failed")}
            </Alert>
          )}

          {state.unconfirmed && (
            <Alert severity="warning" tabIndex={-1} data-save-message="unknown">
              {t("newSamples.unconfirmed.message")}{" "}
              {/* In a new tab, so that what is typed here stays. */}
              <Link component={RouterLink} to="/receiving" target="_blank" rel="noopener">
                {t("newSamples.unconfirmed.register")}
              </Link>
            </Alert>
          )}

          <ErrorSummary state={state} onReveal={reveal} />

          <Box inert={state.saving} onKeyDown={keys.handlers.onKeyDown} onPaste={keys.handlers.onPaste} onFocus={keys.handlers.onFocus}
            sx={{ display: "flex", flexDirection: "column", gap: compact ? 0.75 : 1.5 }}>
            {foldShared ? (
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1, border: "1px solid", borderColor: "divider", borderRadius: 1.5, p: 1 }}>
                <Typography variant="body2">{sharedLine(state.sharedKeys)}</Typography>
                <Button size="small" onClick={() => setSharedOpen(true)} aria-label={t("newSamples.shared.edit")}>{t("newSamples.edit")}</Button>
              </Box>
            ) : (
              <SharedBox state={state} />
            )}

            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <Typography variant="subtitle2">{count}</Typography>
              {!narrow && (
                <ToggleButtonGroup size="small" exclusive value={state.density} sx={chosen} aria-label={t("newSamples.density.label")}
                  onChange={(_, next: "comfortable" | "compact" | null) => next && state.setDensity(next)}>
                  <ToggleButton value="comfortable">{t("newSamples.density.comfortable")}</ToggleButton>
                  <ToggleButton value="compact">{t("newSamples.density.compact")}</ToggleButton>
                </ToggleButtonGroup>
              )}
            </Box>

            {compact && (
              // Sticks directly under the app bar: the page scrolls inside <main>, whose padding is taken back.
              <Box sx={{
                position: "sticky", top: { xs: "-16px", sm: "-24px" }, zIndex: 2, bgcolor: "background.paper",
                border: "1px solid", borderColor: "divider", borderRadius: 1, px: 0.75, py: 0.5
              }}>
                <Typography variant="body2" sx={{ mb: 0.25 }}>{sharedLine(state.sharedKeys)}</Typography>
                {/* The same columns as the samples below; every field keeps its own accessible name. */}
                <Box aria-hidden="true" sx={{ display: "flex", gap: CARD.gap }}>
                  <Box sx={{ width: CARD.number, flexShrink: 0 }}>
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>#</Typography>
                  </Box>
                  <Box sx={{ flex: 1, minWidth: 0, display: "grid", gridTemplateColumns: layout.columns.join(" "), columnGap: 1 }}>
                    {layout.lines.flatMap((line, lineIndex) =>
                      line.map((cell) => (
                        <Box key={cell.controls[0]} sx={{
                          gridColumn: gridColumn(cell), gridRow: lineIndex + 1, minWidth: 0,
                          ...(cell.controls.length > 1 ? { display: "grid", gridTemplateColumns: cellTemplate(cell), gap: 1 } : {})
                        }}>
                          {cell.controls.map((control) => (
                            <Typography key={control} variant="caption" sx={{ fontWeight: 700, lineHeight: 1.4 }}>
                              {fieldLabel(control, t)}{REQUIRED.has(control) && " *"}
                            </Typography>
                          ))}
                        </Box>
                      ))
                    )}
                    <Typography variant="caption" sx={{ gridColumn: `${layout.own.start} / -1`, gridRow: layout.own.line + 1, fontWeight: 700, lineHeight: 1.4 }}>
                      {t("newSamples.ownHead")}
                    </Typography>
                  </Box>
                  <Box sx={{ width: CARD.remove, flexShrink: 0 }} />
                </Box>
              </Box>
            )}

            {visible.map((row) => (
              <SampleCard key={row.id} state={state} row={row} number={state.rows.indexOf(row) + 1} layout={layout} compact={compact} phone={phone} />
            ))}

            {state.removed && (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={state.undoRemove}>{t("newSamples.undo")}</Button>}>
                {t("newSamples.announce.removed", { number: state.removed.index + 1 })}
              </Alert>
            )}

            <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
              <Button variant="outlined" startIcon={<AddIcon />} disabled={state.rows.length >= MAX_RECEIVE_ROWS}
                onClick={() => {
                  addedRow.current = state.addRow();
                  setOnlyTodo(false);
                }}>
                {t("grid.addAnother")}
              </Button>
              <Button variant="outlined" disabled={state.rows.length >= MAX_RECEIVE_ROWS}
                onClick={() => {
                  addedRow.current = state.duplicate(keys.activeRow);
                  setOnlyTodo(false);
                }}>
                {t("newSamples.duplicate", { number: (state.rows.findIndex((r) => r.id === keys.activeRow) + 1) || state.rows.length })}
              </Button>
              {state.openRows.length > 1 && (
                <Button size="small" disabled={state.saving} onClick={state.chooseLaterForRemaining}>
                  {t("newSamples.locations.laterForAll")}
                </Button>
              )}
              {state.rows.length >= MAX_RECEIVE_ROWS && (
                <Typography variant="caption">{t("grid.maxRows", { max: MAX_RECEIVE_ROWS })}</Typography>
              )}
            </Box>
            {!phone && <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("newSamples.help")}</Typography>}
          </Box>

          {/* Over the padding of <main>, so that nothing of the page shows beside or below the bar. */}
          <Box component="footer" sx={{
            position: "sticky", bottom: { xs: "-16px", sm: "-24px" }, zIndex: 3, bgcolor: "background.paper",
            borderTop: "1px solid", borderColor: "divider", mx: { xs: -2, sm: -3 }, mb: { xs: -2, sm: -3 }, px: { xs: 2, sm: 3 },
            py: 1, display: "flex", columnGap: 1.5, rowGap: 0.5, alignItems: "center", flexWrap: { xs: "wrap", lg: "nowrap" },
            "& .MuiButton-root, & .MuiToggleButtonGroup-root": { flexShrink: 0 }
          }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{footerCount}</Typography>
            {showFilter && (
              <>
                <ToggleButtonGroup size="small" exclusive value={onlyTodo ? "todo" : "all"} sx={chosen} aria-label={t("newSamples.filter.label")}
                  onChange={(_, next: "all" | "todo" | null) => next && setOnlyTodo(next === "todo")}>
                  <ToggleButton value="all">{t("newSamples.filter.all", { count: state.rows.length })}</ToggleButton>
                  <ToggleButton value="todo">{t("newSamples.filter.todo", { count: todo.length })}</ToggleButton>
                </ToggleButtonGroup>
                {!phone && <Button size="small" disabled={todo.length === 0} onClick={nextMissing}>{t("newSamples.nextMissing")}</Button>}
              </>
            )}
            {state.savedDraftAt && state.draft.storageAvailable && (
              <Typography variant="caption" sx={{ color: "text.secondary", ...(phone ? { order: 1, width: "100%", fontSize: 11 } : {}) }}>
                {t("newSamples.draftSaved", { time: `${pad(state.savedDraftAt.getHours())}:${pad(state.savedDraftAt.getMinutes())}` })}
              </Typography>
            )}
            {reason && (
              <Typography id="save-off-reason" variant="caption" role="status" sx={{ color: listsFailed ? "error.main" : "text.secondary" }}>{reason}</Typography>
            )}
            {phone && <Box sx={{ width: "100%" }} />}
            {phone && showFilter && <Button size="small" disabled={todo.length === 0} onClick={nextMissing}>{t("newSamples.nextMissing")}</Button>}
            <Box sx={{ flex: 1 }} />
            {!phone && <Button color="inherit" onClick={onBack} disabled={state.saving}>{t("newSample.cancel")}</Button>}
            <Button variant="contained" disabled={!state.canSave} aria-describedby={reason ? "save-off-reason" : undefined}
              onClick={phone ? phoneSave : save}
              startIcon={state.saving ? <CircularProgress size={18} color="inherit" /> : <CheckIcon />}>
              {state.saving ? t("newSample.receiving") : phone ? t("newSamples.check.button") : t("newSample.saveAll")}
            </Button>
          </Box>
        </>
      )}

      <SharedChangeDialog state={state} />
      <ResendDialog state={state} />
      {nextType && (
        <TypeChangeDialog state={state} next={typeLabel(nextType)}
          onStay={() => setNextType(null)}
          onDiscard={() => {
            void state.draft.discard();
            setNextType(null);
            onType(nextType);
          }}
          onSaveFirst={() => {
            saveNext.current = nextType;
            setNextType(null);
            void state.save();
          }}
        />
      )}
      {checking && (
        <CheckAndSaveDialog state={state} onBack={() => setChecking(false)}
          onSave={() => {
            void state.save().then(() => setChecking(false));
          }}
        />
      )}
      {keys.paste && (
        <PasteDialog request={keys.paste} rows={state.rows} shared={state.shared} fields={keys.fields}
          visibleIds={visible.map((r) => r.id)}
          onCancel={keys.closePaste}
          onAccept={(rows, asNew) => {
            state.applyPaste(keys.paste?.rowId ?? null, rows, asNew, visible.map((r) => r.id));
            keys.closePaste();
          }}
        />
      )}
      <DraftGuard dirty={state.dirty} title={t("newSamples.leave.title")}
        message={state.draft.storageAvailable ? t("newSamples.leave.message") : t("newSamples.leave.messageNoDraft")}
        confirmText={t("newSamples.leave.confirm")} />
    </Box>
  );
}
