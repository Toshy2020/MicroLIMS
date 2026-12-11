import { Button, Stack } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { BuilderSelect, editorRow } from "./BuilderSelect";
import type { AggregateFunction, ReportAggregate, ReportField } from "./reportBuilderService";

export const aggregateKey = ({ fn, field }: ReportAggregate) => `${fn}:${field}`;
const functions: AggregateFunction[] = ["Count", "Sum", "Avg", "Min", "Max"];

export function GroupingEditor({ fields, groups, aggregates, onChange, disabled }: {
  fields: ReportField[];
  groups: string[];
  aggregates: ReportAggregate[];
  onChange: (groups: string[], aggregates: ReportAggregate[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation("reports");
  const summable = fields.filter(field => field.summable && field.type === "Number");
  const options = summable.flatMap(field => functions.map(fn => ({ field: field.key, fn })));
  const available = options.find(option => !aggregates.some(item => aggregateKey(item) === aggregateKey(option)));
  const label = (option: ReportAggregate) => t("builder.aggregateLabel", {
    fn: t(`builder.functions.${option.fn}`), field: fields.find(field => field.key === option.field)?.label ?? option.field
  });

  return (
    <Stack spacing={1}>
      {[0, 1].map(index => (
        <BuilderSelect key={index} label={t("builder.groupField", { number: index + 1 })}
          value={groups[index] ?? ""} disabled={disabled || (index === 1 && !groups.length)}
          onChange={key => {
            const next = key ? [...groups.slice(0, index), key, ...groups.slice(index + 1)] : groups.filter((_, i) => i !== index);
            onChange(next, next.length ? aggregates : []);
          }}>
          <option value="">{t("builder.none")}</option>
          {fields.filter(field => !groups.some((group, i) => i !== index && field.key === group))
            .map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
        </BuilderSelect>
      ))}
      {aggregates.map((aggregate, index) => (
        <Stack direction="row" sx={editorRow} key={index}>
          <BuilderSelect label={t("builder.aggregate", { number: index + 1 })} value={aggregateKey(aggregate)} disabled={disabled}
            onChange={key => {
              const next = options.find(option => aggregateKey(option) === key);
              if (next) onChange(groups, aggregates.map((item, i) => i === index ? next : item));
            }}>
            {!options.some(option => aggregateKey(option) === aggregateKey(aggregate)) &&
              <option value={aggregateKey(aggregate)}>{label(aggregate)}</option>}
            {options.filter(option => !aggregates.some((item, i) => i !== index && aggregateKey(item) === aggregateKey(option)))
              .map(option => <option key={aggregateKey(option)} value={aggregateKey(option)}>{label(option)}</option>)}
          </BuilderSelect>
          {!disabled && <Button onClick={() => onChange(groups, aggregates.filter((_, i) => i !== index))}
            aria-label={t("builder.removeAggregate", { number: index + 1 })}>{t("builder.remove")}</Button>}
        </Stack>
      ))}
      {!disabled && <Button sx={{ alignSelf: "flex-start" }} disabled={!groups.length || !available || aggregates.length >= 10}
        onClick={() => { if (available) onChange(groups, [...aggregates, available]); }}>
        {t("builder.addAggregate")}
      </Button>}
    </Stack>
  );
}
