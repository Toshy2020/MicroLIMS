import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "../../../i18n";
import { Alert, Box, Chip, Stack, Typography } from "@mui/material";
import { getErrorMessage } from "../../../utils/errorMessage";
import { MonitoringChecklist } from "../../monitoringPlan/components/MonitoringChecklist";
import { AfterCleaningPreparationService } from "./services/AfterCleaningPreparationService";
import { SamplingPointGrid, SamplingPointGridItem } from "../../testPreparation/components/SamplingPointGrid";
import { useTestDefinitions } from "../../../hooks/useTestDefinitions";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { isTestCodeInLab } from "../water/WaterPreparationForm";

interface PartConfig { id: number; testType: string; testCode: string; isActive?: boolean; needsLimitCheck?: boolean }
interface Part { id: number; name: string; isActive?: boolean; configs?: PartConfig[] }

interface Props {
  sampleId: number;
  machineId: number;
  labSectionId?: number | null;
  /** Ticked at receipt; null when the sample carries none (microbiology). Required, so no caller can forget it. */
  cleaningTechniques: string[] | null;
  onComplete: () => void;
}

// Grid/card-based selection per machine part - checking a part includes ALL of its
// configured tests in this batch (one TestOrder per distinct TestCode
// across every selected part, not one TestOrder per part).
export function AfterCleaningPreparationForm({ sampleId, machineId, labSectionId, cleaningTechniques, onComplete }: Props) {
  const { t } = useTranslation("labConfig");
  const [parts, setParts] = useState<Part[]>([]);
  const [loadingParts, setLoadingParts] = useState(true);
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [monitoringIds, setMonitoringIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const { options: testDefinitions, loading: testDefsLoading, error: testDefsError, reload: reloadTestDefs } = useTestDefinitions();

  useEffect(() => {
    let cancelled = false;
    setLoadingParts(true);
    (async () => {
      try {
        const machineParts: Part[] = await AfterCleaningPreparationService.getPartsForMachine(machineId);
        const withConfigs = await Promise.all(
          machineParts.map(async (p) => ({
            ...p,
            configs: await AfterCleaningPreparationService.getPartConfigurations(p.id)
          }))
        );
        if (!cancelled) {
          setParts(withConfigs);
        }
      } catch {
        if (!cancelled) setParts([]);
      } finally {
        if (!cancelled) setLoadingParts(false);
      }
    })();
    return () => { cancelled = true; };
  }, [machineId]);

  // Every test of a part that belongs to this laboratory, with why it cannot be chosen.
  const reviewedParts = useMemo(() => {
    // A part or limit that is switched off is refused by the server, so it is not offered.
    return parts.filter((part) => part.isActive !== false).map((part) => {
      const tests = (part.configs ?? [])
        .filter((c) => c.isActive !== false && isTestCodeInLab(c.testCode, labSectionId, testDefinitions))
        .map((config) => {
          const def = testDefinitions.find((td) => td.code === config.testCode);
          const technique = def?.cleaningTechnique ?? undefined;
          const inArea = def?.inAfterCleaningArea !== false;
          // Only a physicochemical test has a technique: without the sample's ticks it is not offered.
          const ticked = technique == null ? !cleaningTechniques?.length : Boolean(cleaningTechniques?.includes(technique));
          const needsLimitCheck = Boolean(cleaningTechniques && inArea && ticked && config.needsLimitCheck);
          return { config, technique, inArea, ticked, needsLimitCheck };
        });
      const choosable = tests.filter((test) => test.inArea && test.ticked);
      // A sample is prepared once, so a part with a limit to correct waits as a whole.
      const waitingFor = Array.from(new Set(choosable.filter((x) => x.needsLimitCheck).map((x) => x.config.testCode)));
      return { ...part, tests, choosable, waitingFor };
    });
  }, [parts, testDefinitions, labSectionId, cleaningTechniques]);

  const items: SamplingPointGridItem[] = useMemo(() => {
    const groupName = (technique?: string) =>
      technique ? t(`afterCleaning.group.${technique}`, { defaultValue: technique }) : undefined;
    return reviewedParts.map((part) => {
      const none = part.tests.length > 0 && part.choosable.length === 0;
      const codes = Array.from(new Set(part.tests.map((x) => x.config.testCode)));
      return {
        id: part.id,
        title: part.name,
        subtitle: t("afterCleaning.prep.machinePart"),
        assignedTests: codes,
        tests: cleaningTechniques || part.tests.some((x) => !x.inArea || x.technique)
          ? codes.map((code) => {
              const test = part.tests.find((x) => x.config.testCode === code)!;
              const needsLimitCheck = part.waitingFor.includes(code);
              return {
                code,
                group: groupName(test.technique),
                blockedReason: !test.inArea
                  ? t("afterCleaning.prep.notAfterCleaning")
                  : !test.ticked
                    ? !cleaningTechniques?.length
                      ? t("afterCleaning.prep.ticksUnknownTest")
                      : test.technique
                      ? t("afterCleaning.prep.notTicked", { group: t(`afterCleaning.receiptTick.${test.technique}`, { defaultValue: test.technique }) })
                      : t("afterCleaning.prep.noGroup")
                    : needsLimitCheck
                    ? t("afterCleaning.prep.limitExpectsUv")
                    : undefined
              };
            })
          : undefined,
        note: part.waitingFor.length > 0
          ? t("afterCleaning.prep.partWaits", { tests: part.waitingFor.join(", ") })
          : none
            ? t("afterCleaning.prep.noneChoosable")
            : undefined,
        disabled: part.choosable.length === 0 || part.waitingFor.length > 0
      };
    });
  }, [reviewedParts, cleaningTechniques, t]);

  const ticksUnknown = !cleaningTechniques?.length && reviewedParts.some((part) => part.tests.some((x) => x.technique));

  const toggle = (partId: number) => setChecked((c) => ({ ...c, [partId]: !c[partId] }));

  const handleSelectAll = (select: boolean) => {
    const next: Record<number, boolean> = {};
    items.forEach((item) => {
      if (!item.disabled) {
        next[item.id] = select;
      }
    });
    setChecked(next);
  };

  const confirm = async () => {
    setMessage(null);
    setLoading(true);
    const machinePartConfigurationIds = reviewedParts
      .filter((p) => checked[p.id] && p.waitingFor.length === 0)
      .flatMap((p) => p.choosable.map((x) => x.config.id));

    try {
      await AfterCleaningPreparationService.prepare(sampleId, machinePartConfigurationIds, monitoringIds);
      onComplete();
    } catch (e: unknown) {
      setMessage({ text: getErrorMessage(e, t("afterCleaning.prep.prepareError")), ok: false });
    } finally {
      setLoading(false);
    }
  };

  const isStillLoading = loadingParts || (testDefsLoading && testDefinitions.length === 0);

  return (
    <Box>
      <MonitoringChecklist sampleId={sampleId} onChange={setMonitoringIds} />
      {ticksUnknown && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>{t("afterCleaning.prep.ticksUnknown")}</Alert>
      )}
      {cleaningTechniques && cleaningTechniques.length > 0 && (
        <Stack direction="row" useFlexGap spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", mb: 1.5 }}>
          <Typography sx={{ fontSize: 13 }}>{t("afterCleaning.prep.tickedAtReceipt")}</Typography>
          {cleaningTechniques.map((tick) => (
            <Chip key={tick} size="small" variant="outlined" label={t(`afterCleaning.receiptTick.${tick}`, { defaultValue: tick })} />
          ))}
        </Stack>
      )}
      {testDefsError && testDefinitions.length === 0 ? (
        <LoadErrorAlert
          message={t("afterCleaning.prep.testDefsLoadError")}
          onRetry={() => { void reloadTestDefs().catch(() => {}); }}
        />
      ) : isStillLoading ? (
        <Typography sx={{ fontSize: 13, color: "text.secondary", py: 2 }}>
          {t("afterCleaning.prep.loading")}
        </Typography>
      ) : (
        <SamplingPointGrid
          items={items}
          selectedIds={checked}
          onToggle={toggle}
          onSelectAll={handleSelectAll}
          onConfirm={confirm}
          loading={loading}
          errorMessage={message?.text}
        />
      )}
    </Box>
  );
}
