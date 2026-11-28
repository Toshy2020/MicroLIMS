import { useState } from "react";
import type { InstrumentEquipmentOption } from "../../services/instrumentService";
import { BalanceCheckDialog } from "./BalanceCheckDialog";
import { CapturedValueFieldCore, type CapturedValueFieldProps } from "./CapturedValueFieldCore";

export type { CapturedValueFieldProps };

export function CapturedValueField({
  onBalanceCheckPassed,
  ...props
}: CapturedValueFieldProps) {
  const [checkEquipment, setCheckEquipment] = useState<InstrumentEquipmentOption | null>(null);

  return (
    <>
      <CapturedValueFieldCore
        {...props}
        onOpenBalanceCheck={(eq) => setCheckEquipment(eq)}
      />
      {checkEquipment && (
        <BalanceCheckDialog
          open={Boolean(checkEquipment)}
          equipmentId={checkEquipment.id}
          equipmentCode={checkEquipment.code}
          equipmentName={checkEquipment.name}
          onClose={() => setCheckEquipment(null)}
          onPassed={() => {
            setCheckEquipment(null);
            onBalanceCheckPassed?.();
          }}
        />
      )}
    </>
  );
}
