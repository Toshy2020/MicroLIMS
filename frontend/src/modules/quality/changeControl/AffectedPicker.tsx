import { useId, useMemo, useState } from "react";
import { Box, Button, FormControl, FormControlLabel, FormLabel, MenuItem, Radio, RadioGroup, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { CHANGE_CONTROL_SEARCH_TARGETS, qualityService, type ChangeControlSearchTargetId, type QualityLinkTargetType } from "../../../services/qualityService";
import { RecordPicker } from "../steps/RecordPicker";

// An affected record of a change control as chosen in a form: an existing record found with the search, or a new
// record that does not exist yet and is named by its planned code.
export interface AffectedItem {
  targetType: QualityLinkTargetType;
  targetId: number | null;
  newRecordCode: string | null;
  label: string;
}

const EXTENDED_TYPES = [14, 15, 16, 17, 18, 19] as const satisfies readonly ChangeControlSearchTargetId[];

// searchType is the global search's entity type where it differs from the link type.
const SEARCHABLE: { targetType: QualityLinkTargetType; searchType?: string; typeId?: ChangeControlSearchTargetId }[] = [
  { targetType: "Item" },
  { targetType: "Specification" },
  { targetType: "TestDefinition" },
  { targetType: "Equipment", searchType: "ConfiguredEquipment", typeId: 4 },
  { targetType: "DocumentMaster" },
  ...EXTENDED_TYPES.map((typeId) => ({ targetType: CHANGE_CONTROL_SEARCH_TARGETS[typeId], typeId }))
];

const NEW_TYPES = [
  "Item", "TestDefinition", "Equipment", "DocumentMaster",
  "WaterSamplingConfiguration", "RoomTestConfiguration", "MachinePartConfiguration", "HplcMethod"
] as const;

const PLANNED_CODE_HELP: Partial<Record<(typeof NEW_TYPES)[number], string>> = {
  WaterSamplingConfiguration: "steps.changeControl.affected.waterLimitCodeHelp",
  RoomTestConfiguration: "steps.changeControl.affected.emLimitCodeHelp",
  MachinePartConfiguration: "steps.changeControl.affected.cleaningCodeHelp",
  HplcMethod: "steps.changeControl.affected.methodCodeHelp"
};

const CODE_MAX = 100;

interface AffectedPickerProps {
  onAdd: (item: AffectedItem) => void;
  disabled?: boolean;
}

export function AffectedPicker({ onAdd, disabled = false }: AffectedPickerProps) {
  const { t } = useTranslation("quality");
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [searchType, setSearchType] = useState<string>(SEARCHABLE[0].targetType);
  const [newType, setNewType] = useState<(typeof NEW_TYPES)[number]>("TestDefinition");
  const [code, setCode] = useState("");

  const target = SEARCHABLE.find((entry) => entry.targetType === searchType) ?? SEARCHABLE[0];

  const id = useId();
  const typeId = target.typeId;
  const search = useMemo(
    () => typeId === undefined ? undefined : (query: string, limit: number, signal: AbortSignal) =>
      qualityService.searchChangeControlTargets(typeId, query, limit, signal),
    [typeId]
  );
  const typeLabel = (type: QualityLinkTargetType) =>
    t([`steps.changeControl.affected.kinds.${type}`, `links.targetTypes.${type}`]);

  return (
    <Stack spacing={1.5}>
      <FormControl component="fieldset" disabled={disabled}>
        <FormLabel component="legend" id={`${id}-mode`}>{t("steps.changeControl.affected.mode")}</FormLabel>
        <RadioGroup aria-labelledby={`${id}-mode`} row value={mode} onChange={(e) => setMode(e.target.value === "new" ? "new" : "existing")}>
          <FormControlLabel value="existing" control={<Radio />} label={t("steps.changeControl.affected.existing")} />
          <FormControlLabel value="new" control={<Radio />} label={t("steps.changeControl.affected.new")} />
        </RadioGroup>
      </FormControl>

      {mode === "existing" ? (
        <>
          <TextField
            select
            id={id}
            size="small"
            label={t("steps.changeControl.affected.kind")}
            value={searchType}
            disabled={disabled}
            onChange={(e) => setSearchType(e.target.value)}
          >
            {SEARCHABLE.map((entry) => (
              <MenuItem key={entry.targetType} value={entry.targetType}>
                {typeLabel(entry.targetType)}
              </MenuItem>
            ))}
          </TextField>
          <RecordPicker
            label={t("steps.changeControl.affected.search")}
            key={target.targetType}
            entityTypes={[target.searchType ?? target.targetType]}
            search={search}
            disabled={disabled}
            onPick={(hit) => onAdd({ targetType: target.targetType, targetId: hit.id, newRecordCode: null, label: hit.title })}
          />
        </>
      ) : (
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
          <TextField
            select
            id={id}
            size="small"
            label={t("steps.changeControl.affected.newKind")}
            value={newType}
            disabled={disabled}
            onChange={(e) => {
              setNewType(e.target.value as (typeof NEW_TYPES)[number]);
              setCode("");
            }}
          >
            {NEW_TYPES.map((type) => (
              <MenuItem key={type} value={type}>
                {typeLabel(type)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            id={`${id}-code`}
            label={t("steps.changeControl.affected.code")}
            helperText={t(PLANNED_CODE_HELP[newType] ?? "steps.changeControl.affected.codeHelp")}
            value={code}
            disabled={disabled}
            onChange={(e) => setCode(e.target.value)}
            slotProps={{ htmlInput: { maxLength: CODE_MAX } }}
          />
          <Box>
            <Button
              variant="outlined"
              disabled={disabled || !code.trim()}
              onClick={() => {
                onAdd({ targetType: newType, targetId: null, newRecordCode: code.trim(), label: code.trim() });
                setCode("");
              }}
            >
              {t("steps.changeControl.affected.addNew")}
            </Button>
          </Box>
        </Stack>
      )}
    </Stack>
  );
}
