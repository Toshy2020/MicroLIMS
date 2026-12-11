import { Button, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { BuilderSelect, editorRow } from "./BuilderSelect";
import type { FieldType, Operator, ReportField, ReportFilter } from "./reportBuilderService";

const common: Operator[] = ["Eq", "Neq", "In", "IsEmpty"];
const ordered: Operator[] = [...common, "Gt", "Gte", "Lt", "Lte", "Between"];
const dated: Operator[] = [...ordered, "RelativeDays"];
const operators: Record<FieldType, Operator[]> = {
  Text: [...common, "Contains"],
  Number: ordered,
  Date: dated,
  DateTime: dated,
  Enum: common,
  Bool: common
};

const emptyValues = (op: Operator) => op === "IsEmpty" ? [] : op === "Between" ? ["", ""] : [""];

export function FilterEditor({ fields, filters, onChange, disabled }: {
  filters: ReportFilter[];
  fields: ReportField[];
  onChange: (filters: ReportFilter[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation("reports");
  const change = (index: number, next: ReportFilter) => onChange(filters.map((filter, i) => i === index ? next : filter));

  return (
    <Stack spacing={1}>
      {filters.map((filter, index) => {
        const type = fields.find(field => field.key === filter.field)?.type;
        const choices = type ? operators[type] : common;
        const number = index + 1;
        return (
          <Stack direction="row" sx={editorRow} key={index}>
            <BuilderSelect label={t("builder.filterField", { number })} value={filter.field} disabled={disabled}
              onChange={field => {
                const nextType = fields.find(item => item.key === field)?.type;
                const op = nextType && operators[nextType].includes(filter.op) ? filter.op : "Eq";
                change(index, { field, op, values: op === filter.op ? filter.values : [filter.values[0] ?? ""] });
              }}>
              {fields.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
            </BuilderSelect>
            <BuilderSelect label={t("builder.operator", { number })} value={filter.op} disabled={disabled}
              onChange={op => change(index, { ...filter, op, values: emptyValues(op).map((value, i) => filter.values[i] ?? value) })}>
              {choices.map(op => <option key={op} value={op}>{t(`builder.operators.${op}`)}</option>)}
            </BuilderSelect>
            {filter.values.map((value, valueIndex) => (
              <TextField key={valueIndex} size="small" disabled={disabled} value={value}
                label={t(filter.op === "RelativeDays" ? "builder.days" : "builder.filterValue", {
                  number, valueNumber: valueIndex + 1
                })}
                onChange={event => change(index, {
                  ...filter, values: filter.values.map((item, i) => i === valueIndex ? event.target.value : item)
                })}
              />
            ))}
            {filter.op === "In" && !disabled && <>
              <Button disabled={filter.values.length >= 1000}
                onClick={() => change(index, { ...filter, values: [...filter.values, ""] })}>{t("builder.addValue")}</Button>
              <Button disabled={filter.values.length <= 1}
                onClick={() => change(index, { ...filter, values: filter.values.slice(0, -1) })}>{t("builder.removeValue")}</Button>
            </>}
            {!disabled && <Button onClick={() => onChange(filters.filter((_, i) => i !== index))}
              aria-label={t("builder.removeFilter", { number })}>{t("builder.remove")}</Button>}
          </Stack>
        );
      })}
      {!disabled && <Button sx={{ alignSelf: "flex-start" }} disabled={!fields.length || filters.length >= 50}
        onClick={() => onChange([...filters, { field: fields[0].key, op: "Eq", values: [""] }])}>
        {t("builder.addFilter")}
      </Button>}
    </Stack>
  );
}
