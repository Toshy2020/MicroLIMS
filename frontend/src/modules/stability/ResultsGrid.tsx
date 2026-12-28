import { Box, Link as MuiLink, Stack } from "@mui/material";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { EmptyState, RegisterTable } from "../../components/lab";
import { SectionTitle } from "../../components/SectionTitle";
import { StatusBadge } from "../../components/StatusBadge";
import type { ReportedValue, ResultCell, ResultGrid } from "../../services/stabilityService";
import { idStyle, numericStyle, Signatures, Status } from "./StabilityFields";

type Row = ResultGrid["rows"][number];
const parameterKey = (value: ReportedValue) => value.parameter ?? "";

// A limit is written once beside the test only when every reported value of that parameter has the same text and unit.
// Where the time points differ (another limit set) each cell keeps its own limit; different limits are never merged.
function sharedLimits(row: Row) {
  const texts = new Map<string, { limits: Set<string | null>; units: Set<string> }>();
  for (const value of row.cells.flatMap(cell => cell.values)) {
    const entry = texts.get(parameterKey(value)) ?? { limits: new Set<string | null>(), units: new Set<string>() };
    entry.limits.add(value.limitText);
    entry.units.add(value.unit ?? "");
    texts.set(parameterKey(value), entry);
  }
  return new Map([...texts].flatMap(([parameter, { limits, units }]) => {
    const [only] = limits;
    return limits.size === 1 && units.size === 1 && only ? [[parameter, only] as const] : [];
  }));
}

function Cell({ cell, shared, sampleName }: { cell: ResultCell; shared: ReturnType<typeof sharedLimits>; sampleName: string }) {
  const { t } = useTranslation("stability");
  return <Stack spacing={0.5} sx={{ ...numericStyle, alignItems: "flex-start" }}>
    {cell.resultStatus && <Status value={cell.resultStatus} />}
    {cell.oosConclusion === "Confirmed" && <StatusBadge status="Confirmed" label={t("confirmed")} />}
    {cell.oosConclusion === "Invalidated" && cell.reportableRetestSignature && cell.values.length > 0
      && <Box>{t("invalidatedRetest")}</Box>}
    {cell.values.map((value, index) => <Box key={index}>
      {value.parameter && <strong>{value.parameter} </strong>}
      {value.value ?? t("unavailable")}{value.unit && ` ${value.unit}`}
      {value.limitText && !shared.has(parameterKey(value)) && <Box>{t("limitValue", { limit: value.limitText })}</Box>}
      {value.resultStatus && value.resultStatus !== cell.resultStatus && <Status value={value.resultStatus} />}
    </Box>)}
    {cell.oosNumber && (cell.oosId != null
      ? <MuiLink component={Link} to={`/oos-tracking/${cell.oosId}`} sx={{ ...idStyle, whiteSpace: "nowrap" }}>{cell.oosNumber}</MuiLink>
      : <Box sx={{ ...idStyle, whiteSpace: "nowrap" }}>{cell.oosNumber}</Box>)}
    {!cell.resultStatus && cell.values.length === 0 && <Box>{t("noReportedValue")}</Box>}
    {cell.sampleId != null && <MuiLink component={Link} to={`/samples/${cell.sampleId}/report`} aria-label={sampleName}>{t("openSample")}</MuiLink>}
    {cell.reportableRetestSignature && <Signatures signatures={[cell.reportableRetestSignature]} />}
  </Stack>;
}

export function ResultsGrid({ grids }: { grids: ResultGrid[] }) {
  const { t } = useTranslation("stability");
  if (!grids.length) return <EmptyState title={t("noResults")} />;
  return <Stack spacing={2}>
    {grids.map(grid => <Box component="section" key={`${grid.batchId}-${grid.studyConditionId}`}
      aria-label={t("gridTitle", { batch: grid.batch, condition: grid.condition })}>
      <SectionTitle level={3}>{t("gridTitle", { batch: grid.batch, condition: grid.condition })}</SectionTitle>
      <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
        {grid.columns.map(col => <Box key={col.timePointId} sx={numericStyle}>
          {t("monthValue", { months: col.months })}{" "}<Status value={col.pullStatus ?? "Unplaced"} />
        </Box>)}
      </Stack>
      {/* Each protocol supplies different time-point columns, so this grid keeps its columns out of saved table preferences. */}
      <RegisterTable label={t("gridTitle", { batch: grid.batch, condition: grid.condition })} rows={grid.rows} getRowId={row => row.testCode} empty={{ title: t("noResults") }} columns={[
        { key: "testName", label: t("test"), sortable: true, render: (row: Row) => <Box sx={numericStyle}>
          {row.testName}
          {[...sharedLimits(row)].map(([parameter, limit]) => <Box key={parameter}>
            {parameter && <strong>{parameter} </strong>}{t("limitValue", { limit })}
          </Box>)}
        </Box> },
        ...grid.columns.map(col => ({
          key: String(col.timePointId), label: t("monthValue", { months: col.months }),
          render: (row: Row) => {
            const cell = row.cells.find(c => c.timePointId === col.timePointId);
            return cell ? <Cell cell={cell} shared={sharedLimits(row)}
              sampleName={t("openSampleFor", { months: col.months, batch: grid.batch })} /> : t("unavailable");
          }
        }))
      ]} />
    </Box>)}
  </Stack>;
}
