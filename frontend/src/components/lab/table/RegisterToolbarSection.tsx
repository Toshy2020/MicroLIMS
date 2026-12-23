import type { ReactNode } from "react";
import { BulkActionBar, type BulkAction } from "./BulkActionBar";
import type { RowSelection } from "./useRowSelection";

export interface RegisterToolbarSectionProps {
  toolbar?: ReactNode;
  showSelection: boolean;
  selection?: RowSelection<string | number>;
  actions: BulkAction<string | number>[];
  totalMatching: number;
}

export function RegisterToolbarSection({
  toolbar,
  showSelection,
  selection,
  actions,
  totalMatching,
}: RegisterToolbarSectionProps) {
  return (
    <>
      {toolbar}
      {showSelection && selection && (
        <BulkActionBar
          selection={selection}
          actions={actions}
          totalMatching={totalMatching}
        />
      )}
    </>
  );
}
