import { useTranslation } from "../../../i18n";
import { RegisterTable } from "../../../components/lab/RegisterTable";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../utils/formatDate";
import type { ReportCell, ReportField, ReportRun } from "./reportBuilderService";

export function displayCell(value: ReportCell, field: ReportField, timeZoneId: string): string {
  if (value === null) return "";
  if (typeof value === "string" && field.type === "Date") return formatLabCalendarDate(value);
  if (typeof value === "string" && field.type === "DateTime") return formatDateTimeWithTimeZone(value, { timeZone: timeZoneId, seconds: true });
  return String(value);
}

export function PreviewTable({ result, pageSize = "all" }: {
  result: Pick<ReportRun, "columns" | "rows" | "timeZoneId">;
  pageSize?: 25 | "all";
}) {
  const { t } = useTranslation("reports");
  return (
    <RegisterTable
      columns={result.columns.map((field, index) => ({
        key: field.key,
        label: field.type === "Date" || field.type === "DateTime"
          ? t("builder.dateColumn", { field: field.label, zone: result.timeZoneId }) : field.label,
        numeric: field.type === "Number" || field.type === "Date" || field.type === "DateTime",
        render: (row: { index: number; cells: ReportCell[] }) => displayCell(row.cells[index], field, result.timeZoneId)
      }))}
      rows={result.rows.map((cells, index) => ({ cells, index }))}
      getRowId={row => row.index}
      empty={{ title: t("builder.noRows") }}
      pageSize={pageSize}
    />
  );
}
