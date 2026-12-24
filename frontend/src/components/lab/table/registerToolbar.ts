import { useMemo } from "react";
import { toast } from "sonner";
import { PERMISSIONS } from "../../../routes/routes";
import type { BulkAction } from "./BulkActionBar";
import { exportRegisterRows, MAX_EXPORT_ROWS } from "./exportRows";
import type { RegisterColumn } from "./registerTypes";
import type { RowSelection } from "./useRowSelection";
import type { UseTableState } from "./useTableState";

interface UseRegisterBulkActionsOptions<T> {
  bulkActions?: BulkAction<string | number>[];
  tableKey?: string;
  selection?: RowSelection<string | number>;
  totalMatching?: number;
  rows: T[];
  loadAllMatching?: () => Promise<T[]>;
  getRowId: (row: T) => string | number;
  displayedColumns: RegisterColumn<T>[];
  tableState?: UseTableState;
  exportLabel?: string;
  alwaysSelectable?: boolean;
  authPermissions: readonly string[] | undefined;
  t: (key: string) => string;
}

export function useRegisterBulkActions<T>({
  bulkActions,
  tableKey,
  selection,
  totalMatching,
  rows,
  loadAllMatching,
  getRowId,
  displayedColumns,
  tableState,
  exportLabel,
  alwaysSelectable,
  authPermissions,
  t,
}: UseRegisterBulkActionsOptions<T>) {
  const allBulkActions = useMemo<BulkAction<string | number>[]>(() => {
    const base = bulkActions ? [...bulkActions] : [];
    if (tableKey && !base.some((a) => a.key === "export-csv")) {
      base.push({
        key: "export-csv",
        label: exportLabel ?? t("table.exportCsv"),
        permission: PERMISSIONS.DATA_EXPORT,
        run: async () => {
          if (!selection) return;
          const selectedCount = selection.allMatching
            ? (totalMatching ?? rows.length)
            : selection.selected.size;
          if (selectedCount > MAX_EXPORT_ROWS) {
            toast.error(t("table.exportLimit"));
            return;
          }
          const exportRows = selection.allMatching
            ? loadAllMatching
              ? await loadAllMatching()
              : rows
            : rows.filter((r) => selection.selected.has(getRowId(r)));
          await exportRegisterRows({
            tableKey,
            rows: exportRows,
            columns: displayedColumns.map((c) => ({
              key: String(c.key),
              label: c.label,
              exportLabel: c.exportLabel,
              sortValue: c.sortValue,
              exportValue: c.exportValue,
            })),
            getRowId,
            filters: tableState?.state.filters ?? {},
            search: tableState?.state.search ?? "",
            t,
          });
        },
      });
    }
    return base;
  }, [
    bulkActions,
    tableKey,
    selection,
    totalMatching,
    rows,
    loadAllMatching,
    getRowId,
    displayedColumns,
    tableState,
    exportLabel,
    t,
  ]);

  const permittedBulkActions = useMemo(
    () =>
      allBulkActions.filter(
        (a) => !a.permission || (authPermissions?.includes(a.permission) ?? false)
      ),
    [allBulkActions, authPermissions]
  );

  const showSelection =
    Boolean(selection) &&
    (alwaysSelectable || allBulkActions.length === 0 || permittedBulkActions.length > 0);
  const effectiveTotalMatching = totalMatching ?? rows.length;

  return { allBulkActions, showSelection, effectiveTotalMatching };
}
