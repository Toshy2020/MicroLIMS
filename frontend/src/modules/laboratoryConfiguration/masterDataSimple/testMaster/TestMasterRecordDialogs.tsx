import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChangeReasonDialog } from "../../../../components/config/ChangeReasonDialog";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import type { LaboratorySection } from "../../../../services/laboratorySectionService";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import type { HplcMethodListItem } from "../services/HplcMethodService";
import type { PageArea } from "../testMasterArea";
import { TestMasterWizard } from "../testWizard/TestMasterWizard";
import type { TestMasterLab } from "./testMasterConstants";

interface TestMasterRecordDialogsProps {
  test: TestDefinitionOption;
  activeLab: TestMasterLab;
  area?: PageArea;
  labSections: LaboratorySection[];
  myLabSections: LaboratorySection[];
  hplcMethods: HplcMethodListItem[];
  wizardMode: { kind: "edit" | "duplicate"; test: TestDefinitionOption } | null;
  freezeTarget: TestDefinitionOption | null;
  freezeSaving: boolean;
  freezeError: string | null;
  freezePrompt: ReactNode;
  onWizardDirtyChange: (dirty: boolean) => void;
  onReasonDirtyChange: (dirty: boolean) => void;
  onWizardExited: () => void;
  onWizardClose: () => void;
  onWizardSaved: (createdId: number | null, savedCode: string, mode: "create" | "edit") => void;
  onReloadRecord: () => Promise<void>;
  onFreezeConfirm: (reason: string) => Promise<void>;
  onFreezeCancel: () => void;
}

export function TestMasterRecordDialogs({
  test,
  activeLab,
  area,
  labSections,
  myLabSections,
  hplcMethods,
  wizardMode,
  freezeTarget,
  freezeSaving,
  freezeError,
  freezePrompt,
  onWizardDirtyChange,
  onReasonDirtyChange,
  onWizardExited,
  onWizardClose,
  onWizardSaved,
  onReloadRecord,
  onFreezeConfirm,
  onFreezeCancel
}: TestMasterRecordDialogsProps) {
  const { t } = useTranslation("masterData");

  return (
    <>
      <TestMasterWizard
        open={wizardMode !== null}
        lab={activeLab}
        area={area}
        editingTest={wizardMode?.kind === "edit" ? wizardMode.test : null}
        duplicateFrom={wizardMode?.kind === "duplicate" ? wizardMode.test : null}
        defaultSectionId={test.sectionId ?? ""}
        sections={labSections}
        mySections={myLabSections}
        hplcMethods={hplcMethods}
        onCreateWithSteps={async (payload, cc) => {
          const created = cc
            ? await masterDataOptions.createTestWithSteps(payload, cc)
            : await masterDataOptions.createTestWithSteps(payload);
          await onReloadRecord();
          return created as TestDefinitionOption;
        }}
        onUpdateTest={async (editId, payload, reason, version, cc) => {
          const updated = cc
            ? await masterDataOptions.updateTestDefinition(editId, payload, undefined, undefined, version, reason, cc)
            : reason
              ? await masterDataOptions.updateTestDefinition(editId, payload, undefined, undefined, version, reason)
              : await masterDataOptions.updateTestDefinition(editId, payload, undefined, undefined, version);
          await onReloadRecord();
          return updated as TestDefinitionOption;
        }}
        onReloadDefinitions={onReloadRecord}
        onDirtyChange={onWizardDirtyChange}
        onExited={onWizardExited}
        onClose={onWizardClose}
        onSaved={(saved, savedModel, mode) => onWizardSaved(saved?.id ?? null, savedModel.code.trim(), mode)}
      />

      <ChangeReasonDialog
        open={freezeTarget !== null}
        title={
          freezeTarget
            ? freezeTarget.isActive
              ? t("testMasterPage.freezeDialogTitle", { code: freezeTarget.code })
              : t("testMasterPage.unfreezeDialogTitle", { code: freezeTarget.code })
            : t("testMasterPage.reasonFallbackTitle")
        }
        message={
          freezeTarget?.isActive
            ? t("testMasterPage.freezeDialogMessage")
            : t("testMasterPage.unfreezeDialogMessage")
        }
        confirmText={
          freezeTarget?.isActive
            ? t("testMasterPage.rowActions.freeze")
            : t("testMasterPage.rowActions.unfreeze")
        }
        loading={freezeSaving}
        error={freezeError}
        onDirtyChange={onReasonDirtyChange}
        onConfirm={onFreezeConfirm}
        onCancel={onFreezeCancel}
      />
      {freezePrompt}
    </>
  );
}
