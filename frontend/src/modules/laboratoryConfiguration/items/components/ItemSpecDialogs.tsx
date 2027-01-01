import { ChangeReasonDialog } from "../../../../components/config/ChangeReasonDialog";
import { PastePreviewDialog, type PasteAcceptedRow, type PastePlan } from "../../../../components/entry/PastePreviewDialog";
import { useTranslation } from "../../../../i18n";
import { gradesOf } from "../../specifications/services/gradeGroups";
import type { SpecificationDto } from "../../specifications/services/SpecificationService";
import type { Item } from "../services/ItemService";
import { SpecificationWizard, type TestDefinitionSummary } from "../specWizard/SpecificationWizard";
import { CopySpecificationsDialog } from "./CopySpecificationsDialog";

interface ItemSpecDialogsProps {
  item: Item;
  specs: SpecificationDto[];
  workflowTypeByCode: Record<string, string>;
  testDefinitionByCode: Record<string, TestDefinitionSummary>;
  dialogOpen: boolean;
  editingSpec: SpecificationDto | null;
  copyOpen: boolean;
  pendingDelete: SpecificationDto | null;
  pendingReinstate: SpecificationDto | null;
  deleting: boolean;
  reasonError: string | null;
  pastePreviewCells: string[][] | null;
  pastePlan: PastePlan;
  onWizardDirtyChange: (dirty: boolean) => void;
  onCopyDirtyChange: (dirty: boolean) => void;
  onReasonDirtyChange: (dirty: boolean) => void;
  onCloseWizard: () => void;
  onWizardSuccess: () => Promise<void>;
  onCloseCopy: () => void;
  onSpecsCopied: () => void;
  onCopyCompleted: (count: number) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (reason: string) => void;
  onCancelReinstate: () => void;
  onConfirmReinstate: (reason: string) => void;
  onAcceptPaste: (rows: PasteAcceptedRow[]) => void;
  onCancelPaste: () => void;
  onRestoreFocus: () => void;
}

export function ItemSpecDialogs(p: ItemSpecDialogsProps) {
  const { t } = useTranslation("labConfig");

  return (
    <>
      <SpecificationWizard
        open={p.dialogOpen}
        item={p.item}
        editingSpec={p.editingSpec}
        preselectedTestCode={null}
        workflowTypeByCode={p.workflowTypeByCode}
        testDefinitionByCode={p.testDefinitionByCode}
        existingSpecs={p.specs}
        onDirtyChange={p.onWizardDirtyChange}
        onExited={p.onRestoreFocus}
        onClose={p.onCloseWizard}
        onSuccess={p.onWizardSuccess}
      />

      {p.copyOpen && (
        <CopySpecificationsDialog
          item={p.item}
          testDefinitionByCode={p.testDefinitionByCode}
          onClose={p.onCloseCopy}
          onDirtyChange={p.onCopyDirtyChange}
          onSpecsCreated={p.onSpecsCopied}
          onCompleted={p.onCopyCompleted}
        />
      )}

      <ChangeReasonDialog
        open={p.pendingDelete != null}
        title={t("items.specifications.reasonDialogs.deleteTitle")}
        message={
          p.pendingDelete
            ? t("items.specifications.reasonDialogs.deleteMessage", {
                label: p.pendingDelete.parameterName || p.pendingDelete.testCode,
                gradesText: gradesOf(p.pendingDelete).length > 1
                  ? t("items.specifications.reasonDialogs.gradesSuffix", { grades: gradesOf(p.pendingDelete).join(", ") })
                  : "",
                itemName: p.item.name
              })
            : undefined
        }
        confirmText={t("items.specifications.reasonDialogs.confirm")}
        loading={p.deleting}
        error={p.reasonError}
        onDirtyChange={p.onReasonDirtyChange}
        onCancel={p.onCancelDelete}
        onConfirm={p.onConfirmDelete}
      />

      <ChangeReasonDialog
        open={p.pendingReinstate != null}
        title={t("items.specifications.reasonDialogs.reinstateTitle")}
        message={
          p.pendingReinstate
            ? t("items.specifications.reasonDialogs.reinstateMessage", {
                label: p.pendingReinstate.parameterName || p.pendingReinstate.testCode,
                itemName: p.item.name
              })
            : undefined
        }
        confirmText={t("items.specifications.reasonDialogs.reinstateConfirm")}
        loading={p.deleting}
        error={p.reasonError}
        onDirtyChange={p.onReasonDirtyChange}
        onCancel={p.onCancelReinstate}
        onConfirm={p.onConfirmReinstate}
      />

      {p.pastePreviewCells && (
        <PastePreviewDialog
          open
          plan={p.pastePlan}
          cells={p.pastePreviewCells}
          onAccept={p.onAcceptPaste}
          onCancel={p.onCancelPaste}
        />
      )}
    </>
  );
}
