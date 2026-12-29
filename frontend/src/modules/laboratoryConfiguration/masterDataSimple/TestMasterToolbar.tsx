import { useState } from "react";
import { Box, Button, Collapse, FormControl, InputLabel, MenuItem, Select, Stack } from "@mui/material";
import TuneIcon from "@mui/icons-material/Tune";
import type { TFunction } from "i18next";
import { FilterBar } from "../../../components/lab";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import type { useTableState } from "../../../components/lab/table/useTableState";
import { workflowTypeLabel } from "./testMaster/testMasterRegisterHelpers";
import { TEST_MASTER_DEFAULT_COLUMNS, TEST_MASTER_TABLE_KEY } from "./useTestMasterRegisterState";

export function TestMasterLabSelect({
  scopeOptions,
  selectedLabCode,
  onSelect,
  tr
}: {
  scopeOptions: { code: string; name: string }[];
  selectedLabCode: string;
  onSelect: (code: string | null) => void;
  tr: TFunction;
}) {
  if (scopeOptions.length <= 1) return null;
  const matched = scopeOptions.find((o) => o.code.toUpperCase() === selectedLabCode.toUpperCase());
  return (
    <FormControl size="small" sx={{ minWidth: 220 }}>
      <InputLabel id="test-masters-lab-label" shrink>
        {tr("scope.laboratorySelectLabel", { ns: "common" })}
      </InputLabel>
      <Select
        labelId="test-masters-lab-label"
        notched
        label={tr("scope.laboratorySelectLabel", { ns: "common" })}
        value={matched ? matched.code : ""}
        onChange={(e) => onSelect(e.target.value || null)}
        sx={{ minHeight: { xs: 44, sm: undefined } }}
      >
        {scopeOptions.map((opt) => (
          <MenuItem key={opt.code} value={opt.code}>
            {opt.name}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}

export function TestMasterToolbar({
  tableState,
  searchQuery,
  typeFilter,
  workflowTypes,
  resultCount,
  loading,
  isPhone,
  onRefresh,
  tr
}: {
  tableState: ReturnType<typeof useTableState>;
  searchQuery: string;
  typeFilter: string;
  workflowTypes: string[];
  resultCount: number;
  loading: boolean;
  isPhone: boolean;
  onRefresh: () => void;
  tr: TFunction;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersPanelEl, setFiltersPanelEl] = useState<HTMLDivElement | null>(null);

  const typeSelectControl = (
    <FormControl size="small" sx={{ minWidth: { xs: "100%", sm: 170 } }}>
      <Select
        value={typeFilter}
        onChange={(e) => tableState.setFilter("type", e.target.value === "All" ? "" : e.target.value)}
        inputProps={{ "aria-label": tr("testMastersRegister.typeFilterLabel") }}
        renderValue={(val) =>
          val === "All"
            ? tr("testMastersRegister.typeFilterAll")
            : `${tr("testMastersRegister.typeFilterLabel")}: ${workflowTypeLabel(val, tr)}`
        }
        sx={{ minHeight: { xs: 44, sm: undefined } }}
      >
        <MenuItem value="All">{tr("testMastersRegister.typeFilterAll")}</MenuItem>
        {workflowTypes.map((wt) => (
          <MenuItem key={wt} value={wt}>
            {workflowTypeLabel(wt, tr)}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );

  return (
    <TableToolbar
      tableKey={TEST_MASTER_TABLE_KEY}
      tableState={tableState}
      showSearch={false}
      defaultColumns={TEST_MASTER_DEFAULT_COLUMNS}
    >
      <FilterBar
        embedded
        search={searchQuery}
        onSearch={tableState.setSearch}
        placeholder={tr("testMastersRegister.searchPlaceholder")}
        searchAriaLabel={tr("testMastersRegister.searchAria")}
        resultCount={resultCount}
        loading={loading}
        refreshing={loading}
        onRefresh={onRefresh}
        detailsContainer={isPhone ? filtersPanelEl : undefined}
      >
        {isPhone ? (
          <Button
            variant="outlined"
            startIcon={<TuneIcon />}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
            sx={{ textTransform: "none", minHeight: 44 }}
          >
            {tr("testMastersRegister.filtersButton")}
          </Button>
        ) : (
          typeSelectControl
        )}
      </FilterBar>
      {isPhone && (
        <Collapse in={filtersOpen}>
          <Stack spacing={1.5} sx={{ pt: 1.5 }}>
            {typeSelectControl}
            <Box ref={setFiltersPanelEl} />
          </Stack>
        </Collapse>
      )}
    </TableToolbar>
  );
}
