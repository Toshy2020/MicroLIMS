import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Box } from "@mui/material";
import { AccessNotAvailable } from "../../../pages/AccessNotAvailable";
import { LabScopeNotice } from "../../../components/LabScopeNotice";
import { WorkspaceSkeleton } from "../../../components/WorkspaceSkeleton";
import { useHasPermission } from "../../../contexts/AuthContext";
import { useMyLabs } from "../../../hooks/useMyLabs";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { FP_WORKSPACE_PATH, RMPM_WORKSPACE_PATH } from "../../../routes/physchemWorkspacePath";
import { laboratorySectionService, type LaboratorySection } from "../../../services/laboratorySectionService";
import type { SampleCategoryKey } from "../types/receivingTypes";
import { originOf, workspaceCategories, type Origin } from "./origins";
import { shortLabName, type LabMode } from "./model";
import { NewSamplesForm } from "./NewSamplesForm";
import { ReceivedBanner } from "./ReceivedBanner";
import { labelTargets, type Received } from "./received";
import { PrintLabelsDialog } from "../../../components/labels/PrintLabelsDialog";
import { usePostCreateLabelPrint } from "../../../components/labels/usePostCreateLabelPrint";
import type { SavedSample } from "./useNewSamples";

const REGISTER_CATEGORIES: SampleCategoryKey[] = ["product", "rm", "pm"];

// Full page "New samples", opened from the receiving register or a laboratory workspace (?from=).
export function NewSamplesPage() {
  const [params] = useSearchParams();
  const origin = originOf(params.get("from"));
  return origin ? <WorkspaceEntry key={origin.from} origin={origin} /> : <RegisterEntry />;
}

function RegisterEntry() {
  const { t } = useTranslation("receiving");
  // Free choice of laboratory needs both: "any laboratory" and the right to receive at all.
  const anyLab = useHasPermission(PERMISSIONS.SAMPLES_RECEIVE);
  const receives = useHasPermission(PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB);
  if (!anyLab || !receives) return <AccessNotAvailable />;
  return (
    <Entry originName={t("page.title")} backPath="/receiving" categories={REGISTER_CATEGORIES} labMode={{ kind: "choose" }} />
  );
}

function WorkspaceEntry({ origin }: { origin: Origin }) {
  const { t } = useTranslation("receiving");
  // A workspace takes samples for its own laboratory.
  const mayReceive = useHasPermission(PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB);
  const { codes, physchemAreas, loading, error, reload } = useMyLabs();
  const [sections, setSections] = useState<LaboratorySection[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    laboratorySectionService
      .getSections()
      .then((data) => !cancelled && setSections(data ?? []))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    reload();
    setAttempt((n) => n + 1);
  }, [reload]);

  if (!mayReceive) return <AccessNotAvailable />;
  if (loading || (!sections && !failed && !error)) return <WorkspaceSkeleton />;
  if (error || failed) return <LabScopeNotice kind="error" titleComponent="h1" onRetry={retry} />;
  if (!codes.includes(origin.code) || (origin.area && !physchemAreas.includes(origin.area))) return <AccessNotAvailable />;
  const section = sections?.find((s) => s.sectionCode === origin.code);
  if (!section) return <LabScopeNotice kind="error" titleComponent="h1" description={t("workspace.labLoadFailed")} onRetry={retry} />;

  const backPath = origin.from === "micro" ? "/microbiology/workspace" : origin.from === "fp" ? FP_WORKSPACE_PATH : RMPM_WORKSPACE_PATH;
  return (
    <Entry
      originName={t(`newSamples.origin.${origin.from}`)}
      backPath={backPath}
      categories={workspaceCategories(origin.code, origin.area)}
      labMode={{ kind: "fixed", sectionId: section.sectionId, code: origin.code, name: shortLabName(section.sectionName) }}
    />
  );
}

function Entry({ originName, backPath, categories, labMode }: {
  originName: string;
  backPath: string;
  categories: SampleCategoryKey[];
  labMode: LabMode;
}) {
  const navigate = useNavigate();
  const [category, setCategory] = useState<SampleCategoryKey>(categories[0]);
  // A new form after "save these first", even when the same type is opened again.
  const [round, setRound] = useState(0);
  const [received, setReceived] = useState<Received | null>(null);

  const print = usePostCreateLabelPrint();

  const finished = (samples: SavedSample[], next: SampleCategoryKey | null) => {
    const result: Received = {
      samples: samples.map((s) => ({
        id: s.sampleId, referenceNumber: s.referenceNumber, warnings: s.warnings, preparationStatus: s.preparationStatus
      }))
    };
    if (next) {
      setReceived(result);
      print.offerPrint(labelTargets(result));
      setCategory(next);
      setRound((n) => n + 1);
    } else {
      navigate(backPath, { state: { received: result } });
    }
  };

  return (
    <Box>
      {received && (
        <ReceivedBanner received={received} onClose={() => setReceived(null)} onPrint={() => print.offerPrint(labelTargets(received))} />
      )}
      <PrintLabelsDialog open={print.dialogOpen} targets={print.targets} onClose={print.closeDialog} />
      <NewSamplesForm
        key={`${category}-${round}`}
        category={category}
        allowedCategories={categories}
        labMode={labMode}
        originName={originName}
        backPath={backPath}
        onBack={() => navigate(backPath)}
        onType={setCategory}
        onFinished={finished}
      />
    </Box>
  );
}
