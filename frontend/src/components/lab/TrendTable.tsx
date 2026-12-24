import { DetailTable, type DetailColumn } from "./DetailTable";

export type TrendColumn<T> = Pick<DetailColumn<T>, "key" | "label" | "numeric" | "render">;

interface TrendTableProps<T> {
  columns: TrendColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string | number;
  loading?: boolean;
  announceLoading?: boolean;
  emptyTitle: string;
  // Names the table for assistive technology.
  label: string;
}

// A small read-only table for server-grouped report rows: every row is in the order the server sent, no paging,
// no export (trend exports are not offered by the API). Passes no rows while loading so old rows never remain
// visible under a new grouping or filter heading.
export function TrendTable<T>({
  columns,
  rows,
  getRowId,
  loading,
  announceLoading,
  emptyTitle,
  label
}: TrendTableProps<T>) {
  return (
    <DetailTable
      label={label}
      columns={columns}
      rows={loading ? [] : rows}
      getRowId={(row) => getRowId(row)}
      loading={loading}
      announceLoading={announceLoading}
      emptyTitle={emptyTitle}
      dense
    />
  );
}
