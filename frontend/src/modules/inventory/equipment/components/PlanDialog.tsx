import { useCallback, useState } from "react";
import { Button } from "@mui/material";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useTranslation } from "../../../../i18n";
import type { EquipmentItem } from "../types/equipmentTypes";
import { EquipmentScheduleSection } from "./EquipmentScheduleSection";

interface Props {
  // Which plan is being changed; null = closed.
  part: "calibration" | "maintenance" | null;
  equipment: EquipmentItem;
  onClose: () => void;
  onSaved: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onReload?: () => void;
  reloading?: boolean;
}

/** "Change calibration plan" / "Change maintenance plan": one plan and the reason for the change. */
export function PlanDialog({ part, equipment, onClose, onSaved, onDirtyChange, onReload, reloading }: Props) {
  const { t } = useTranslation("inventory");
  const [dirty, setDirty] = useState(false);
  // Stable: the section reports its state from effects, and a new function each render would loop them.
  const changeDirty = useCallback((value: boolean) => {
    setDirty(value);
    onDirtyChange?.(value);
  }, [onDirtyChange]);
  const close = () => {
    changeDirty(false);
    onClose();
  };
  const guard = useDiscardGuard(dirty, close);

  return (
    <>
      <FloatingDialog
        open={part !== null}
        onClose={guard.requestClose}
        maxWidth="sm"
        title={t(part === "maintenance" ? "equipment.record.changeMaintenancePlan" : "equipment.record.changeCalibrationPlan")}
        actions={<Button color="inherit" onClick={guard.requestClose}>{t("common.cancel")}</Button>}
      >
        {part !== null && (
          <EquipmentScheduleSection
            part={part}
            equipment={equipment}
            onDirtyChange={changeDirty}
            onReload={onReload}
            reloading={reloading}
            onSaved={() => {
              close();
              onSaved();
            }}
          />
        )}
      </FloatingDialog>
      {guard.confirmation}
    </>
  );
}
