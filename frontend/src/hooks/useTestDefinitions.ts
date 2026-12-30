import { useCallback, useEffect, useRef, useState } from "react";
import type { CleaningGroup } from "../services/masterDataOptions";
import type { CleaningTechnique } from "../modules/laboratoryConfiguration/afterCleaning/cleaningTechniques";
import type { TitrationDefinitionFields } from "../modules/laboratoryConfiguration/masterDataSimple/titrationConfig";
import { reportClientError } from "../services/errorReporter";
import type { PhyschemArea } from "../modules/laboratoryConfiguration/masterDataSimple/testMasterArea";
import {
  masterDataOptions,
  CreateTestDefinitionPayload,
  SaveTestWithStepsPayload,
  UpdateTestDefinitionPayload,
  MoistureRole,
  UvCalculationMode
} from "../services/masterDataOptions";

export type { MoistureRole, UvCalculationMode };

export interface TestDefinitionOption extends TitrationDefinitionFields {
  id: number;
  // Row version, sent back as If-Match when this record is edited.
  version?: number;
  code: string;
  displayName: string;
  isActive: boolean;
  workflowType: string;
  equationType?: string;
  requiresSystemSuitability?: boolean;
  methodAbbreviation?: string | null;
  sstMaxRsdPercent?: number | null;
  sstMinResolution?: number | null;
  sstMaxTailingFactor?: number | null;
  sstMinTheoreticalPlates?: number | null;
  replicateCount?: number | null;
  evaluationBasis?: "Mean" | "EachValue" | "Min" | "Max" | null;
  conditionFields?: string | null;
  usesTare?: boolean | null;
  dissolutionS1Offset?: number | null;
  dissolutionS2MinOffset?: number | null;
  dissolutionS3MinOffset?: number | null;
  dissolutionS3MaxBelowS2Min?: number | null;
  disintegrationStage1Units?: number | null;
  disintegrationStage2Units?: number | null;
  disintegrationMaxStage1Failures?: number | null;
  disintegrationMinPassTotal?: number | null;
  wvUnitCount?: number | null;
  wvTabletBand1MaxMg?: number | null;
  wvTabletBand1Percent?: number | null;
  wvTabletBand2MaxMg?: number | null;
  wvTabletBand2Percent?: number | null;
  wvTabletBand3Percent?: number | null;
  wvTabletMaxOutside?: number | null;
  wvCapsuleInnerPercent?: number | null;
  wvCapsuleOuterPercent?: number | null;
  wvCapsuleS1MaxOutside?: number | null;
  wvCapsuleS1MaxForRetest?: number | null;
  wvCapsuleS2ExtraUnits?: number | null;
  wvCapsuleS2MaxOutside?: number | null;
  hplcMethodId?: number | null;
  icpMode?: "Assay" | "Impurity" | null;
  icpSampleForm?: "Solid" | "Liquid" | null;
  icpTheoreticalAmount?: number | null;
  icpSpecificGravity?: number | null;
  icpElements?: { id: number; displayOrder: number; symbol: string; targetPpm?: number | null; cleaningLimitPpm?: number | null }[] | null;
  sectionId?: number;
  section?: {
    id: number;
    name: string;
    code: string;
  };
  physchemArea?: PhyschemArea | null;
  cleaningGroup?: CleaningGroup | null;
  /** After-cleaning technique, worked out by the server; empty for a test that is not physicochemical. */
  cleaningTechnique?: CleaningTechnique | null;
  /** False for a raw materials and packaging test: preparation in after cleaning refuses it. */
  inAfterCleaningArea?: boolean;
  perContainer?: boolean;
  moistureRole?: MoistureRole;
  coaDisplayOrder?: number | null;
  requalificationMonths?: number | null;
  uvCalculationMode?: UvCalculationMode | null;
  uvSpecificAbsorbance?: number | null;
  uvTotalVolumeMl?: number | null;
  uvStandardVolumeMl?: number | null;
  uvStandardEntryId?: number | null;
  uvStandardEntryName?: string | null;
}

// Backs every TestCode picker in the app (Items, Water Sampling Points,
// Room Test Configurations, Machine Part Configurations) with the one
// canonical Test Master list, instead of each screen free-typing codes
// by hand. See backend TestDefinition.cs for why this exists.
//
// `options` is the full list (active + frozen) - TestMasterPage needs
// to see everything. `activeOptions` is what the pickers should offer
// for a *new* selection; frozen tests are deliberately excluded there
// but a picker's already-selected value is looked up against the full
// `options` list so an existing assignment to a since-frozen test still
// renders correctly.
export function useTestDefinitions() {
  const [options, setOptions] = useState<TestDefinitionOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState(false);
  const seqRef = useRef(0);

  const reload = useCallback(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    return masterDataOptions.getTestDefinitions().then((data: TestDefinitionOption[]) => {
      if (seq !== seqRef.current) return;
      setOptions(data);
      setHasLoaded(true);
      setLoading(false);
      setError(false);
    }, (failure: unknown) => {
      if (seq !== seqRef.current) return;
      setLoading(false);
      setError(true);
      throw failure;
    });
  }, []);

  // A caller that does not show `error` must not fail silently: the failed load reaches the error log.
  useEffect(() => { reload().catch((failure: unknown) => reportClientError({ error: failure, source: "unhandledRejection" })); }, [reload]);

  // Adds a brand-new test to the Test Master (from the Test Master page's
  // Add Test dialog) and returns it so the caller can open it immediately.
  const addNew = async (
    codeOrPayload: string | CreateTestDefinitionPayload,
    displayName?: string,
    sectionId?: number | null,
    changeControl?: string
  ) => {
    const created = changeControl
      ? await masterDataOptions.createTestDefinition(codeOrPayload, displayName, sectionId, changeControl)
      : await masterDataOptions.createTestDefinition(codeOrPayload, displayName, sectionId);
    await reload();
    return created as TestDefinitionOption;
  };

  // The trailing changeControl on the writes below is the approved change control number for a
  // laboratory whose change-control gate is on (CONF-227).
  const addWithSteps = async (payload: SaveTestWithStepsPayload, changeControl?: string) => {
    const created = changeControl
      ? await masterDataOptions.createTestWithSteps(payload, changeControl)
      : await masterDataOptions.createTestWithSteps(payload);
    await reload();
    return created as TestDefinitionOption;
  };

  const update = async (
    id: number,
    codeOrPayload: string | UpdateTestDefinitionPayload,
    displayName?: string,
    sectionId?: number | null,
    reason?: string,
    versionOverride?: number,
    changeControl?: string
  ) => {
    const version = versionOverride ?? options.find((o) => o.id === id)?.version;
    const updated = changeControl
      ? await masterDataOptions.updateTestDefinition(id, codeOrPayload, displayName, sectionId, version, reason, changeControl)
      : reason
        ? await masterDataOptions.updateTestDefinition(id, codeOrPayload, displayName, sectionId, version, reason)
        : await masterDataOptions.updateTestDefinition(id, codeOrPayload, displayName, sectionId, version);
    await reload();
    return updated as TestDefinitionOption;
  };

  const setActive = async (id: number, isActive: boolean, reason?: string, changeControl?: string, versionOverride?: number) => {
    const version = versionOverride ?? options.find((o) => o.id === id)?.version;
    if (isActive) {
      if (changeControl) await masterDataOptions.unfreezeTestDefinition(id, version, reason, changeControl);
      else if (reason) await masterDataOptions.unfreezeTestDefinition(id, version, reason);
      else await masterDataOptions.unfreezeTestDefinition(id, version);
    } else {
      if (changeControl) await masterDataOptions.freezeTestDefinition(id, version, reason, changeControl);
      else if (reason) await masterDataOptions.freezeTestDefinition(id, version, reason);
      else await masterDataOptions.freezeTestDefinition(id, version);
    }
    await reload();
  };

  return { options, activeOptions: options.filter((o) => o.isActive), loading, hasLoaded, error, addNew, addWithSteps, update, setActive, reload };
}
