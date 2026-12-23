import { DetailTable, type DetailColumn } from "./DetailTable";

export type TrendColumn<T> = Pick<DetailColumn<T>, "key" | "label" | "numeric" | "render">;

interface TrendTableProps<T> {
  columns: TrendColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string | number;
  loading?: boolean;
  emptyTitle: string;
  // Names the table for assistive technology.
  label: string;
}

// A small read-only table for server-grouped report rows: every row is in the order the server sent, no paging,
// no export (trend exports are not offered by the API). Delegates to DetailTable.
export function TrendTable<T>({ columns, rows, getRowId, loading, emptyTitle, label }: TrendTableProps<T>) {
  return (
    <DetailTable
      label={label}
      columns={columns}
      rows={rows}
      getRowId={(row) => getRowId(row)}
      loading={loading}
      emptyTitle={emptyTitle}
      dense
    />
  );
}
