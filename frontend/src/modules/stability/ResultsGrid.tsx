import { Box, Link as MuiLink, Stack } from "@mui/material";
import { Link } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { EmptyState, RegisterTable } from "../../components/lab";
import { SectionTitle } from "../../components/SectionTitle";
import type { ResultCell, ResultGrid } from "../../services/stabilityService";
import { idStyle, numericStyle, Signatures, Status } from "./StabilityFields";

function Cell({ cell }: { cell: ResultCell }) {
  const { t } = useTranslation("stability");
  return <Stack spacing={0.5} sx={{ ...numericStyle, alignItems: "flex-start" }}>
    {cell.resultStatus && <Status value={cell.resultStatus} />}
    {cell.oosConclusion === "Confirmed" && <Box>{t("confirmed")}</Box>}
    {cell.oosConclusion === "Invalidated" && cell.reportableRetestSignature && cell.values.length > 0
      && <Box>{t("invalidatedRetest")}</Box>}
    {cell.values.map((value, index) => <Box key={index}>
      {value.parameter && <strong>{value.parameter} </strong>}
      {value.value ?? t("unavailable")}{value.unit && ` ${value.unit}`}
      {value.limitText && <Box>{t("limitValue", { limit: value.limitText })}</Box>}
      {value.resultStatus && value.resultStatus !== cell.resultStatus && <Status value={value.resultStatus} />}
    </Box>)}
    {cell.oosNumber && (cell.oosId != null
      ? <MuiLink component={Link} to={`/oos-tracking/${cell.oosId}`} sx={idStyle}>{cell.oosNumber}</MuiLink>
      : <Box sx={idStyle}>{cell.oosNumber}</Box>)}
    {cell.sampleId != null && <MuiLink component={Link} to={`/samples/${cell.sampleId}/report`}>{t("openSample")}</MuiLink>}
    {cell.reportableRetestSignature && <Signatures signatures={[cell.reportableRetestSignature]} />}
    {!cell.resultStatus && !cell.sampleId && cell.values.length === 0 && <Box>{t("noReportedValue")}</Box>}
  </Stack>;
}

export function ResultsGrid({ grids }: { grids: ResultGrid[] }) {
  const { t } = useTranslation("stability");
  if (!grids.length) return <EmptyState title={t("noResults")} />;
  return <Stack spacing={2}>
    {grids.map(grid => <Box component="section" key={`${grid.batchId}-${grid.studyConditionId}`}
      aria-label={t("gridTitle", { batch: grid.batch, condition: grid.condition })}>
      <SectionTitle>{t("gridTitle", { batch: grid.batch, condition: grid.condition })}</SectionTitle>
      <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }}>
        {grid.columns.map(col => <Box key={col.timePointId} sx={numericStyle}>
          {t("monthValue", { months: col.months })}{" "}<Status value={col.pullStatus ?? "Unplaced"} />
        </Box>)}
      </Stack>
      {/* Each protocol supplies different time-point columns, so this grid keeps its columns out of saved table preferences. */}
      <RegisterTable rows={grid.rows} getRowId={row => row.testCode} empty={{ title: t("noResults") }} columns={[
        { key: "testName", label: t("test"), sortable: true },
        ...grid.columns.map(col => ({
          key: String(col.timePointId), label: t("monthValue", { months: col.months }),
          render: (row: ResultGrid["rows"][number]) => {
            const cell = row.cells.find(c => c.timePointId === col.timePointId);
            return cell ? <Cell cell={cell} /> : t("unavailable");
          }
        }))
      ]} />
    </Box>)}
  </Stack>;
}
