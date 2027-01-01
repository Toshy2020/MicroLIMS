import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { useTranslation } from "../../../../i18n";
import { getMySections, getSections, type LaboratorySection } from "../../../../services/laboratorySectionService";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { HplcMethodService, type HplcMethodListItem } from "../services/HplcMethodService";
import { MaterialMasterService } from "../services/MaterialMasterService";
import { SolutionMasterService } from "../services/SolutionMasterService";
import { TestItemsService } from "../services/TestItemsService";
import { isStepDrivenWorkflow } from "./workflowStepTypes";

export function useTestMasterRecordData(id: number) {
  const { t } = useTranslation("masterData");
  const [definitions, setDefinitions] = useState<TestDefinitionOption[] | null>(null);
  const [allSections, setAllSections] = useState<LaboratorySection[]>([]);
  const [mySections, setMySections] = useState<LaboratorySection[] | null>(null);
  const [mySectionsError, setMySectionsError] = useState(false);
  const [hplcMethods, setHplcMethods] = useState<HplcMethodListItem[]>([]);
  const [solutionNames, setSolutionNames] = useState<Record<number, string>>({});
  const [materialNames, setMaterialNames] = useState<Record<number, string>>({});
  const [outageSources, setOutageSources] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stepCount, setStepCount] = useState<number | null>(null);
  const [itemCount, setItemCount] = useState<number | null>(null);

  const activeIdRef = useRef(id);
  activeIdRef.current = id;
  const abortRef = useRef<AbortController | null>(null);

  const loadRecord = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = id;
    setLoading(true);
    setLoadError(null);
    setMySectionsError(false);
    const failed: string[] = [];

    try {
      const [defs, secs, mine, methods] = await Promise.all([
        masterDataOptions.getTestDefinitions(),
        getSections(controller.signal).catch(() => {
          failed.push(t("testMasterRecord.outageSections"));
          return null;
        }),
        getMySections(controller.signal).catch(() => null),
        HplcMethodService.getAll(false, undefined, controller.signal).catch(() => {
          failed.push(t("testMastersRegister.outageHplcMethods"));
          return null;
        })
      ]);
      if (controller.signal.aborted || activeIdRef.current !== reqId) return;
      setDefinitions(defs);
      if (secs !== null) setAllSections(secs);
      if (mine !== null) {
        setMySections(mine);
        setMySectionsError(false);
      } else {
        setMySectionsError(true);
      }
      if (methods !== null) setHplcMethods(methods);

      const found = (defs as TestDefinitionOption[]).find((d) => d.id === reqId);
      if (found) {
        const needsSolutions = found.titrantSolutionMasterId != null || found.titrationExcessSolutionMasterId != null;
        const needsMaterials =
          found.titrationStandardEntryId != null ||
          found.titrationIndicatorEntryId != null ||
          found.uvStandardEntryId != null;
        const [solRes, matRes] = await Promise.all([
          needsSolutions
            ? SolutionMasterService.getAll("Titrant").catch(() => {
                failed.push(t("testMasterRecord.outageSolutions"));
                return null;
              })
            : Promise.resolve(null),
          needsMaterials
            ? Promise.all([
                MaterialMasterService.getAll("ReferenceStandard"),
                MaterialMasterService.getAll("Indicator")
              ])
                .then(([std, ind]) => [...std, ...ind])
                .catch(() => {
                  failed.push(t("testMasterRecord.outageMaterials"));
                  return null;
                })
            : Promise.resolve(null)
        ]);
        if (!controller.signal.aborted && activeIdRef.current === reqId) {
          if (solRes) setSolutionNames(Object.fromEntries(solRes.map((s) => [s.id, s.name])));
          if (matRes) setMaterialNames(Object.fromEntries(matRes.map((m) => [m.id, `${m.name} (${m.code})`])));
        }
        TestItemsService.getItems(reqId, { page: 1, pageSize: 1 }, controller.signal)
          .then((res) => {
            if (!controller.signal.aborted && activeIdRef.current === reqId) setItemCount(res.totalCount);
          })
          .catch(() => {});
        if (isStepDrivenWorkflow(found.workflowType)) {
          masterDataOptions
            .getTestWorkflowSteps(reqId)
            .then((rows) => {
              if (!controller.signal.aborted && activeIdRef.current === reqId) {
                setStepCount(Array.isArray(rows) ? rows.length : 0);
              }
            })
            .catch(() => {});
        }
      }
      if (!controller.signal.aborted && activeIdRef.current === reqId) {
        setOutageSources(failed);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err) || activeIdRef.current !== reqId) return;
      setLoadError(getErrorMessage(err, t("testMasterRecord.loadError")));
    } finally {
      if (!controller.signal.aborted && activeIdRef.current === reqId) setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void loadRecord();
    return () => abortRef.current?.abort();
  }, [loadRecord]);

  return {
    definitions,
    allSections,
    mySections,
    mySectionsError,
    hplcMethods,
    solutionNames,
    materialNames,
    outageSources,
    loading,
    loadError,
    stepCount,
    setStepCount,
    itemCount,
    setItemCount,
    loadRecord
  };
}
