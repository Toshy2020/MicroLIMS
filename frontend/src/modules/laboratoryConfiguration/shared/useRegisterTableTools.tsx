import { useState, type ReactNode } from "react";
import { Box } from "@mui/material";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import type { UseTableState } from "../../../components/lab/table/useTableState";

export interface RegisterTableRef {
  tableKey: string;
  tableState: UseTableState;
}

// Saved views, density and columns of a register. A wide screen shows them at the
// end of the filter bar; a phone shows them inside the opened "Filters" part,
// while the notices about a view stay visible whether it is open or not.
export function useRegisterTableTools(table: RegisterTableRef | undefined, isPhone: boolean): {
  end: ReactNode;
  panel: ReactNode;
  notices: ReactNode;
} {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  if (!table) return { end: null, panel: null, notices: null };
  const toolbar = (container?: HTMLElement | null) => (
    <TableToolbar tableKey={table.tableKey} tableState={table.tableState} showSearch={false} bare actionsContainer={container} />
  );
  if (!isPhone) return { end: toolbar(), panel: null, notices: null };
  return {
    end: null,
    panel: <Box ref={setSlot} sx={{ "& .MuiButtonBase-root": { minHeight: 44, minWidth: 44 }, "& > div": { maxWidth: "100%" } }} />,
    notices: toolbar(slot)
  };
}
