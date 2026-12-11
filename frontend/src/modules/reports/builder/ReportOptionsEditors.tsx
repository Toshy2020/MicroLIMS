import { Button, Stack } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { BuilderSelect, editorRow } from "./BuilderSelect";
import { aggregateKey } from "./GroupingEditor";
import type { ChartType, ReportField, ReportSpec } from "./reportBuilderService";

const chartTypes: ChartType[] = ["Bar", "Line", "Pie"];

function groupedFields(spec: ReportSpec, fields: ReportField[]) {
  return fields.filter(field => spec.groupBy.includes(field.key));
}

function aggregateFields(spec: ReportSpec, fields: ReportField[]) {
  return spec.aggregates.flatMap(aggregate => {
    const field = fields.find(item => item.key === aggregate.field);
    return field ? [{ ...field, key: aggregateKey(aggregate), type: aggregate.fn === "Count" ? "Number" as const : field.type }] : [];
  });
}

export function reconcileGrouping(spec: ReportSpec, fields: ReportField[]): ReportSpec {
  const group = groupedFields(spec, fields);
  const aggregates = aggregateFields(spec, fields);
  const available = spec.groupBy.length ? [...group, ...aggregates] : fields;
  const sort = spec.sort.filter(item => available.some(field => field.key === item.field));
  const chart = spec.chart;
  const validChart = chart && group.some(field => field.key === chart.x)
    && available.some(field => field.key === chart.y && field.type === "Number");
  return { ...spec, sort, chart: validChart ? chart : null };
}

export function SortEditor({ spec, fields, onChange, disabled }: EditorProps) {
  const { t } = useTranslation("reports");
  const options = spec.groupBy.length ? [...groupedFields(spec, fields), ...aggregateFields(spec, fields)] : fields;
  const label = (field: ReportField) => {
    const aggregate = spec.aggregates.find(item => aggregateKey(item) === field.key);
    return aggregate ? t("builder.aggregateLabel", { fn: t(`builder.functions.${aggregate.fn}`), field: field.label }) : field.label;
  };
  const update = (index: number, change: Partial<ReportSpec["sort"][number]>) => {
    onChange({ ...spec, sort: spec.sort.map((item, i) => i === index ? { ...item, ...change } : item) });
  };
  const available = options.find(field => !spec.sort.some(item => item.field === field.key));

  return (
    <Stack spacing={1}>
      {spec.sort.map((item, index) => (
        <Stack direction="row" sx={editorRow} key={index}>
          <BuilderSelect label={t("builder.sortField", { number: index + 1 })} value={item.field} disabled={disabled}
            onChange={field => update(index, { field })}>
            {options.filter(field => !spec.sort.some((other, i) => i !== index && other.field === field.key))
              .map(field => <option key={field.key} value={field.key}>{label(field)}</option>)}
          </BuilderSelect>
          <BuilderSelect label={t("builder.sortDirection", { number: index + 1 })}
            value={item.descending ? "descending" : "ascending"} disabled={disabled}
            onChange={direction => update(index, { descending: direction === "descending" })}>
            <option value="ascending">{t("builder.ascending")}</option>
            <option value="descending">{t("builder.descending")}</option>
          </BuilderSelect>
          {!disabled && <Button aria-label={t("builder.removeSort", { number: index + 1 })}
            onClick={() => onChange({ ...spec, sort: spec.sort.filter((_, i) => i !== index) })}>{t("builder.remove")}</Button>}
        </Stack>
      ))}
      {!disabled && <Button sx={{ alignSelf: "flex-start" }} disabled={!available || spec.sort.length >= 5}
        onClick={() => { if (available) onChange({ ...spec, sort: [...spec.sort, { field: available.key, descending: false }] }); }}>
        {t("builder.addSort")}
      </Button>}
    </Stack>
  );
}

interface EditorProps {
  spec: ReportSpec;
  fields: ReportField[];
  onChange: (spec: ReportSpec) => void;
  disabled?: boolean;
}

export function ChartEditor({ spec, fields, onChange, disabled }: EditorProps) {
  const { t } = useTranslation("reports");
  const group = groupedFields(spec, fields);
  const numeric = [...group, ...aggregateFields(spec, fields)].filter(field => field.type === "Number");
  const chart = spec.chart;
  return (
    <Stack direction="row" sx={editorRow}>
      <BuilderSelect label={t("builder.chartType")} value={chart?.type ?? ""} disabled={disabled || !group.length || !numeric.length}
        onChange={type => onChange({
          ...spec, chart: type && group.length && numeric.length
            ? { type, x: chart?.x ?? group[0].key, y: chart?.y ?? numeric[0].key } : null
        })}>
        <option value="">{t("builder.none")}</option>
        {chartTypes.map(type => <option key={type} value={type}>{t(`builder.chartTypes.${type}`)}</option>)}
      </BuilderSelect>
      {chart && <>
        <BuilderSelect label={t("builder.chartCategory")} value={chart.x} disabled={disabled}
          onChange={x => onChange({ ...spec, chart: { ...chart, x } })}>
          {group.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
        </BuilderSelect>
        <BuilderSelect label={t("builder.chartValue")} value={chart.y} disabled={disabled}
          onChange={y => onChange({ ...spec, chart: { ...chart, y } })}>
          {numeric.map(field => {
            const aggregate = spec.aggregates.find(item => aggregateKey(item) === field.key);
            return <option key={field.key} value={field.key}>{aggregate
              ? t("builder.aggregateLabel", { fn: t(`builder.functions.${aggregate.fn}`), field: field.label })
              : field.label}</option>;
          })}
        </BuilderSelect>
      </>}
    </Stack>
  );
}
