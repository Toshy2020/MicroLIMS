import { useEffect, useState } from "react";
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, FormControlLabel, TextField, Typography } from "@mui/material";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { Ltr } from "../../../components/Ltr";
import { useHasPermission } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { translateServerDetail } from "../../../i18n/serverMessages";
import { PERMISSIONS } from "../../../routes/routes";
import { periodLabel } from "../../monitoringPlan/statusDisplay";
import type { MonitoringChecklist } from "../../monitoringPlan/types";
import { SamplingPointGrid, type SamplingPointGridItem } from "../../testPreparation/components/SamplingPointGrid";
import { ReceiveService } from "../services/ReceiveService";
import type { PreparationChoice, PreparationChoiceQuery } from "../types/receivingTypes";
import { isChemistryCleaning } from "./checks";
import { choosable, sameGroup, toLocationChoice, unfulfilled, type LocationKind } from "./locations";
import type { SampleRow } from "./model";
import type { NewSamples } from "./useNewSamples";

interface Props {
  state: NewSamples;
  row: SampleRow;
  number: number;
  kind: LocationKind;
  query: PreparationChoiceQuery;
  onClose: () => void;
}

// The window in which one sample's points, rooms or machine parts are chosen. Nothing is recorded here.
export function LocationChooser({ state, row, number, kind, query, onClose }: Props) {
  const { t } = useTranslation("receiving");
  const { t: tMonitoring } = useTranslation("monitoring");
  useTranslation("serverMessages");
  const planAllowed = useHasPermission(PERMISSIONS.MONITORING_PLAN_VIEW);
  const [attempt, setAttempt] = useState(0);
  const [offered, setOffered] = useState<PreparationChoice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [plan, setPlan] = useState<MonitoringChecklist | null>(null);
  const [planState, setPlanState] = useState<"loading" | "ready" | "failed">(planAllowed ? "loading" : "ready");
  const [selected, setSelected] = useState<Record<number, boolean>>(() =>
    Object.fromEntries((row.choice?.ids ?? []).map((id) => [id, true])));
  const [ticked, setTicked] = useState<number[]>(() => row.choice?.occurrences.map((o) => o.id) ?? []);
  const [search, setSearch] = useState("");
  const [forOthers, setForOthers] = useState(false);

  // Plan entries already ticked on another unsaved sample.
  const takenBy = new Map<number, number>();
  state.rows.forEach((other, index) => {
    if (other.id !== row.id) other.choice?.occurrences.forEach((o) => takenBy.set(o.id, index + 1));
  });
  const others = state.rows.filter((other) => sameGroup(kind, state.labMode, row, other));

  const { category, groupId, labSectionId, previousProductItemId, techniques } = query;
  useEffect(() => {
    const controller = new AbortController();
    setOffered(null);
    setFailed(false);
    ReceiveService.getPreparationChoices(
      { category, groupId, labSectionId, previousProductItemId, techniques }, controller.signal)
      .then((data) => !controller.signal.aborted && setOffered(data ?? []))
      .catch(() => !controller.signal.aborted && setFailed(true));
    return () => controller.abort();
  }, [category, groupId, labSectionId, previousProductItemId, techniques, attempt]);

  const hadChoice = Boolean(row.choice);
  useEffect(() => {
    if (!planAllowed) return;
    const controller = new AbortController();
    setPlanState("loading");
    ReceiveService.getReceiptPlan({ category, groupId, labSectionId }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setPlan(data);
        setPlanState("ready");
        // The plan ticks what is overdue or due now, when the sample is first looked at.
        if (!hadChoice)
          setTicked(data.sections.flatMap((s) => s.occurrences).filter((o) => o.preTicked).map((o) => o.occurrenceId));
      })
      .catch(() => !controller.signal.aborted && setPlanState("failed"));
    return () => controller.abort();
  }, [planAllowed, category, groupId, labSectionId, hadChoice, attempt]);

  const sections = plan?.sections.filter((s) => s.occurrences.length > 0) ?? [];
  const entries = sections.flatMap((s) => s.occurrences);
  const activeTicks = ticked.filter((id) => !takenBy.has(id));
  const occurrences = activeTicks.map((id) => {
    const entry = entries.find((o) => o.occurrenceId === id);
    return entry
      ? { id, label: `${entry.target} (${periodLabel(entry.periodKey, tMonitoring)})` }
      : row.choice?.occurrences.find((o) => o.id === id) ?? { id, label: String(id) };
  });
  const choice = toLocationChoice(offered ?? [], (offered ?? []).filter((o) => selected[o.id]).map((o) => o.id), occurrences);
  const missed = unfulfilled(plan, activeTicks, choice.choiceIds);

  const needle = search.trim().toLowerCase();
  const shown = (offered ?? []).filter((o) =>
    !needle || [o.title, o.subtitle ?? "", ...o.tests.map((x) => x.testCode)].join(" ").toLowerCase().includes(needle));
  const items: SamplingPointGridItem[] = shown.map((o) => ({
    id: o.id,
    title: o.title,
    subtitle: o.subtitle ?? undefined,
    assignedTests: o.tests.map((x) => x.testCode),
    disabled: !choosable(o),
    tests: o.tests.some((x) => x.technique || x.blocked)
      ? o.tests.map((x) => {
          const group = x.technique ? t(`newSamples.locations.technique.${x.technique}`, { defaultValue: x.technique }) : undefined;
          const notTicked = x.blocked?.code === "Monitoring.PartTestTechniqueNotChosen" && group;
          return {
            code: x.testCode,
            group,
            blockedReason: notTicked
              ? t("newSamples.locations.notTicked", { technique: group })
              : x.blocked ? translateServerDetail(x.blocked) : undefined
          };
        })
      : undefined,
    note: o.blocked ? t("newSamples.locations.partWaits", { reason: translateServerDetail(o.blocked) }) : undefined
  }));

  const groupName = kind === "ac"
    ? state.master.machines.find((m) => m.id === row.machineId)?.name
    : (kind === "water" ? state.master.waterDepartments : state.master.departments).find((d) => d.id === row.departmentId)?.name;
  const subject = [groupName, kind === "ac" ? row.previousProductName : ""].filter(Boolean).join(" · ");

  const use = () => {
    state.update(row.id, { choice, chooseLater: false, undoChoice: undefined, choiceRemoved: undefined });
    // Plan entries and storage belong to one sample each.
    if (forOthers) others.forEach((other) => state.update(other.id, { choice: { ...choice, occurrences: [] } }));
    onClose();
  };

  return (
    <FloatingDialog
      open
      title={t(`newSamples.locations.${kind}.title`, { number })}
      onClose={onClose}
      maxWidth="md"
      actions={
        <>
          <Button onClick={onClose}>{t("newSample.cancel")}</Button>
          <Button variant="contained" disabled={!choice.ids.length || planState === "loading"} onClick={use}>
            {t(`newSamples.locations.${kind}.use`, { count: choice.ids.length })}
          </Button>
        </>
      }
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {[subject, t("newSamples.locations.nothingRecorded")].filter(Boolean).join(". ")}
        </Typography>
        {kind === "ac" && isChemistryCleaning(state.labMode) && (
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
            <Typography variant="body2">{t("newSamples.locations.ticked")}</Typography>
            {row.techniques?.map((x) => (
              <Chip key={x} size="small" variant="outlined" label={x === "Other" ? t("grid.otherTests") : x} />
            ))}
          </Box>
        )}

        {planState === "failed" && (
          <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => setAttempt((n) => n + 1)}>{t("grid.retry")}</Button>}>
            {t("newSamples.locations.planFailed")}
          </Alert>
        )}
        {sections.length > 0 && (
          <Box component="fieldset" sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, p: 1, m: 0 }}>
            <Typography component="legend" variant="subtitle2">{t("monitoring:checklist.title")}</Typography>
            {sections.map((section) => (
              <Box key={section.key}>
                <Typography variant="caption" sx={{ fontWeight: 700, color: section.key === "overdue" ? "error.main" : "text.secondary" }}>
                  {t(`newSamples.locations.planSection.${section.key}`, { defaultValue: section.title })}
                </Typography>
                {section.occurrences.map((o) => {
                  const taken = takenBy.get(o.occurrenceId);
                  return (
                    <FormControlLabel key={o.occurrenceId} sx={{ display: "flex", alignItems: "flex-start" }} disabled={taken !== undefined}
                      control={
                        <Checkbox size="small" checked={activeTicks.includes(o.occurrenceId)}
                          onChange={(e) => setTicked((prev) => e.target.checked
                            ? [...prev, o.occurrenceId]
                            : prev.filter((id) => id !== o.occurrenceId))} />
                      }
                      label={
                        <Box>
                          <Typography variant="body2">
                            <Ltr>{o.target}</Ltr>{[periodLabel(o.periodKey, tMonitoring), o.remainingItems.map((i) => i.label).join(", ")]
                              .map((part) => ` · ${part}`).join("")}
                          </Typography>
                          {taken !== undefined && (
                            <Typography variant="caption">{t("newSamples.locations.takenBy", { number: taken })}</Typography>
                          )}
                        </Box>
                      }
                    />
                  );
                })}
              </Box>
            ))}
          </Box>
        )}
        {missed.length > 0 && (
          <Alert severity="warning">
            {t("newSamples.locations.unfulfilled", {
              names: occurrences.filter((o) => missed.includes(o.id)).map((o) => o.label).join(", ")
            })}
          </Alert>
        )}

        {failed ? (
          <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => setAttempt((n) => n + 1)}>{t("grid.retry")}</Button>}>
            {t("newSamples.locations.failed")}
          </Alert>
        ) : !offered ? (
          <Box sx={{ display: "flex", justifyContent: "center", p: 3 }}>
            <CircularProgress aria-label={t("newSamples.loading")} />
          </Box>
        ) : offered.length === 0 ? (
          <Alert severity="info">{t(`newSamples.locations.${kind}.empty`)}</Alert>
        ) : (
          <>
            <TextField size="small" label={t("newSamples.locations.search")} value={search} onChange={(e) => setSearch(e.target.value)} />
            {shown.length === 0 && <Typography role="status" variant="body2">{t("newSamples.locations.noMatch")}</Typography>}
            <SamplingPointGrid
              items={items}
              selectedIds={selected}
              selectedTotal={choice.ids.length}
              onToggle={(id) => setSelected((prev) => ({ ...prev, [id]: !prev[id] }))}
              onSelectAll={(select) => setSelected((prev) => ({
                ...prev,
                ...Object.fromEntries(shown.filter(choosable).map((o) => [o.id, select]))
              }))}
            />
            {others.length > 0 && (
              <FormControlLabel
                control={<Checkbox size="small" checked={forOthers} onChange={(e) => setForOthers(e.target.checked)} />}
                label={<Typography variant="body2">{t(`newSamples.locations.${kind}.sameFor`, { count: others.length })}</Typography>}
              />
            )}
          </>
        )}
      </Box>
    </FloatingDialog>
  );
}
