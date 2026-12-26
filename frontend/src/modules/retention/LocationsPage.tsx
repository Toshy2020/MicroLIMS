import { useCallback, useMemo, useState } from "react";
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { PrintLabelButton } from "../../components/labels/PrintLabelButton";
import { MetaBadge } from "../../components/StatusBadge";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { EquipmentInventoryService } from "../inventory/equipment/services/EquipmentInventoryService";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService, storageLevels } from "../../services/retentionService";
import type { StorageLevel, StorageLocationDto } from "../../services/retentionService";
import { serverMessage } from "../../utils/errorMessage";
import { Choice, Ellipsis, idStyle, numericStyle, ReadState, RetentionForm, RetentionStatus } from "./RetentionFields";
import { useRetentionRead } from "./useRetentionRead";
import { useReturnFocus } from "../stability/useReturnFocus";
import { pageHeading } from "./pageAddress";
import { useStabilityRead } from "../stability/useStabilityRead";

interface TreeRow {
  id: number;
  location: StorageLocationDto;
  depth: number;
}

function buildLocationTree(locations: StorageLocationDto[]): TreeRow[] {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const children = new Map<number | null, StorageLocationDto[]>();
  for (const loc of locations) {
    const parentKey = loc.parentId !== null && byId.has(loc.parentId) ? loc.parentId : null;
    const list = children.get(parentKey) ?? [];
    list.push(loc);
    children.set(parentKey, list);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.code.localeCompare(b.code));
  }
  const rows: TreeRow[] = [];
  const visit = (parentId: number | null, depth: number) => {
    for (const loc of children.get(parentId) ?? []) {
      rows.push({ id: loc.id, location: loc, depth });
      visit(loc.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

type EditState =
  | { mode: "create"; parent: StorageLocationDto | null }
  | { mode: "edit"; location: StorageLocationDto };

function allowedChildLevels(parent: StorageLocationDto | null): StorageLevel[] {
  if (!parent) return [...storageLevels];
  const parentIndex = storageLevels.indexOf(parent.level);
  return storageLevels.slice(parentIndex + 1);
}

function LocationDialog({
  state,
  sections,
  equipment,
  equipmentAvailable,
  equipmentLoadFailed,
  close,
  changed
}: {
  state: EditState;
  sections: { sectionId: number; sectionName: string }[];
  equipment: { id: number; code: string; instrumentType: string; sectionId: number | null; status: string }[];
  equipmentAvailable: boolean;
  equipmentLoadFailed: boolean;
  close: () => void;
  changed: () => void;
}) {
  const { t } = useTranslation("retention");
  const isEdit = state.mode === "edit";
  const parent = state.mode === "create" ? state.parent : null;
  const availableLevels = useMemo(
    () => (isEdit ? [state.location.level] : allowedChildLevels(parent)),
    [isEdit, state, parent]
  );

  const [sectionId, setSectionId] = useState<string>(() => {
    if (isEdit) return String(state.location.sectionId);
    if (parent) return String(parent.sectionId);
    return sections.length === 1 ? String(sections[0].sectionId) : "";
  });
  const [level, setLevel] = useState<StorageLevel>(() =>
    isEdit ? state.location.level : (availableLevels[0] ?? "Room")
  );
  const [code, setCode] = useState(() => (isEdit ? state.location.code : ""));
  const [name, setName] = useState(() => (isEdit ? state.location.name : ""));
  const [storageCondition, setStorageCondition] = useState(() =>
    isEdit ? (state.location.storageCondition ?? "") : ""
  );
  const [equipmentId, setEquipmentId] = useState(() =>
    isEdit && state.location.equipmentId != null ? String(state.location.equipmentId) : ""
  );
  const [gridRows, setGridRows] = useState(() =>
    isEdit && state.location.gridRows != null ? String(state.location.gridRows) : ""
  );
  const [gridColumns, setGridColumns] = useState(() =>
    isEdit && state.location.gridColumns != null ? String(state.location.gridColumns) : ""
  );
  const [notes, setNotes] = useState(() => (isEdit ? (state.location.notes ?? "") : ""));

  const sectionEquipment = useMemo(() => {
    const sid = sectionId ? Number(sectionId) : null;
    return equipment.filter((e) => sid === null || e.sectionId === null || e.sectionId === sid);
  }, [equipment, sectionId]);

  // Compared with what the window opens with, so an untouched window closes without a question.
  const entries = [sectionId, level, code, name, storageCondition, equipmentId, gridRows, gridColumns, notes].join("\u0000");
  const [openingEntries] = useState(entries);

  const title = isEdit
    ? t("locations.editTitle", { code: state.location.code })
    : parent
      ? t("locations.addChildTitle", { parent: `${parent.code} · ${parent.name}` })
      : t("locations.newTitle");

  const parsedEquipmentId = level === "Unit" && equipmentId.trim() ? Number(equipmentId) : null;
  const parsedRows = level === "Box" && gridRows.trim() ? Number(gridRows) : null;
  const parsedCols = level === "Box" && gridColumns.trim() ? Number(gridColumns) : null;

  return (
    <RetentionForm
      title={title}
      submitLabel={t(isEdit ? "locations.updateLocation" : "locations.createLocation")}
      dirty={entries !== openingEntries}
      close={close}
      disabled={!code.trim() || !name.trim() || (!isEdit && !parent && sections.length > 1 && !sectionId)}
      submit={async () => {
        if (isEdit) {
          await retentionService.updateLocation(state.location.id, state.location.version, {
            code: code.trim(),
            name: name.trim(),
            equipmentId: parsedEquipmentId,
            gridRows: parsedRows,
            gridColumns: parsedCols,
            notes: notes.trim() || null,
            storageCondition: storageCondition.trim() || null
          });
        } else {
          await retentionService.createLocation({
            code: code.trim(),
            name: name.trim(),
            level,
            parentId: parent?.id ?? null,
            equipmentId: parsedEquipmentId,
            gridRows: parsedRows,
            gridColumns: parsedCols,
            sectionId: parent ? parent.sectionId : sectionId ? Number(sectionId) : null,
            notes: notes.trim() || null,
            storageCondition: storageCondition.trim() || null
          });
        }
        changed();
      }}
    >
      <Stack spacing={2}>
        {!isEdit && !parent && sections.length > 0 && (
          <Choice
            label={t("fields.section")}
            value={sectionId}
            onChange={setSectionId}
            optional={sections.length === 1}
            items={sections.map((s) => ({ value: String(s.sectionId), label: s.sectionName }))}
          />
        )}
        {!isEdit && (
          <Choice
            label={t("locations.level")}
            value={level}
            onChange={(val) => {
              const found = storageLevels.find((l) => l === val);
              if (found) setLevel(found);
            }}
            items={availableLevels.map((l) => ({ value: l, label: t(`locations.levels.${l}`) }))}
          />
        )}
        <TextField
          required
          label={t("locations.code")}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          slotProps={{ input: { sx: idStyle } }}
        />
        <TextField required label={t("locations.name")} value={name} onChange={(e) => setName(e.target.value)} />
        <TextField
          label={t("locations.storageCondition")}
          value={storageCondition}
          onChange={(e) => setStorageCondition(e.target.value)}
          placeholder={t("locations.storageConditionPlaceholder")}
        />
        {level === "Unit" &&
          (equipmentAvailable ? (
            <Choice
              optional
              label={t("locations.equipment")}
              value={equipmentId}
              onChange={setEquipmentId}
              items={sectionEquipment.map((e) => ({
                value: String(e.id),
                label: `${e.code} · ${e.instrumentType} (${t(`common:statuses.${e.status}`, { defaultValue: e.status })})`
              }))}
            />
          ) : (
            <Stack spacing={1}>
              {equipmentLoadFailed && (
                <Alert severity="warning">{t("locations.equipmentLoadFailed")}</Alert>
              )}
              <TextField
                type="number"
                label={t("locations.equipmentIdOptional")}
                value={equipmentId}
                onChange={(e) => setEquipmentId(e.target.value)}
                slotProps={{ htmlInput: { min: 1 } }}
              />
            </Stack>
          ))}
        {level === "Box" && (
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              type="number"
              fullWidth
              label={t("locations.gridRows")}
              value={gridRows}
              onChange={(e) => setGridRows(e.target.value)}
              helperText={t("locations.gridRowsHelp")}
              slotProps={{ htmlInput: { min: 1, max: 26 } }}
            />
            <TextField
              type="number"
              fullWidth
              label={t("locations.gridColumns")}
              value={gridColumns}
              onChange={(e) => setGridColumns(e.target.value)}
              helperText={t("locations.gridColumnsHelp")}
              slotProps={{ htmlInput: { min: 1, max: 30 } }}
            />
          </Stack>
        )}
        <TextField
          multiline
          rows={2}
          label={t("locations.notes")}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Stack>
    </RetentionForm>
  );
}

export function LocationsPage() {
  const { t } = useTranslation("retention");
  const { permissions } = useAuth();
  const canManage = permissions.includes(PERMISSIONS.RETENTION_MANAGE);
  const canReadEquipment = permissions.includes(PERMISSIONS.EQUIPMENT_MANAGE);

  const [sectionFilter, setSectionFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [editState, setEditState] = useState<EditState>();
  const [deactivateTarget, setDeactivateTarget] = useState<StorageLocationDto>();
  const [deactivateReason, setDeactivateReason] = useState("");
  const [reactivateTarget, setReactivateTarget] = useState<StorageLocationDto>();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadLocations = useCallback(
    (signal: AbortSignal) =>
      retentionService.listLocations(
        {
          sectionId: sectionFilter ? Number(sectionFilter) : undefined,
          includeInactive
        },
        signal
      ),
    [sectionFilter, includeInactive]
  );
  const loadSections = useCallback((signal: AbortSignal) => laboratorySectionService.getMySections(signal), []);
  const loadEquipment = useCallback(
    (signal: AbortSignal) => (canReadEquipment ? EquipmentInventoryService.getAll(signal) : Promise.resolve([])),
    [canReadEquipment]
  );

  const locationsRead = useStabilityRead(loadLocations);
  const focus = useReturnFocus(locationsRead.stale, pageHeading);
  const reload = () => {
    locationsRead.retry();
    focus.restore();
  };
  const sectionsRead = useRetentionRead(loadSections);
  const equipmentRead = useRetentionRead(loadEquipment);

  const treeRows = useMemo(() => buildLocationTree(locationsRead.data ?? []), [locationsRead.data]);

  const outageSources = [
    ...(sectionsRead.result?.error ? [t("fields.section")] : []),
    ...(equipmentRead.result?.error ? [t("locations.equipment")] : [])
  ];

  return (
    <LabPage
      title={t("locations.title")}
      subtitle={t("locations.subtitle")}
      actions={
        canManage && (
          <Box component="span" onFocusCapture={focus.onFocusCapture}>
            <Button variant="contained" onClick={() => setEditState({ mode: "create", parent: null })}>
              {t("locations.newButton")}
            </Button>
          </Box>
        )
      }
      filters={
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: { sm: "center" } }}>
          <Choice
            optional
            emptyLabel={t("filters.allLaboratories")}
            label={t("fields.section")}
            value={sectionFilter}
            onChange={setSectionFilter}
            items={(sectionsRead.result?.data ?? []).map((s) => ({
              value: String(s.sectionId),
              label: s.sectionName
            }))}
          />
          <FormControlLabel
            control={
              <Checkbox checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} />
            }
            label={t("locations.showInactive")}
          />
        </Stack>
      }
    >
      <PartialOutageBanner
        sources={outageSources}
        onRetry={() => {
          sectionsRead.retry();
          equipmentRead.retry();
        }}
      />
      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      {locationsRead.error !== undefined && <ReadState error={locationsRead.error} retry={locationsRead.retry} />}
      {locationsRead.stale && locationsRead.loading && (
        <Typography variant="body2" role="status">{t("record.updating")}</Typography>
      )}
      {(locationsRead.data !== undefined || locationsRead.error === undefined) && (
        <Box aria-busy={locationsRead.loading || undefined} onFocusCapture={focus.onFocusCapture}>
          <RegisterTable<TreeRow>
            label={t("locations.title")}
            tableKey="retention.locations"
            rows={treeRows}
            loading={!locationsRead.data}
            getRowId={(row) => row.id}
            empty={{ title: t("locations.empty") }}
            columns={[
              {
                key: "code",
                label: t("locations.code"),
                sortable: true,
                sortValue: ({ location }) => location.code,
                render: ({ location, depth }) => (
                  <Stack direction="row" spacing={1} sx={{ alignItems: "center", pl: depth * 3, whiteSpace: "nowrap" }}>
                    <MetaBadge label={t(`locations.levels.${location.level}`)} />
                    <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                      {location.code}
                    </Box>
                  </Stack>
                )
              },
              {
                key: "name",
                label: t("locations.name"),
                sortable: true,
                sortValue: ({ location }) => location.name,
                render: ({ location }) => <Ellipsis value={location.name} />
              },
              {
                key: "storageCondition",
                label: t("locations.storageCondition"),
                sortable: true,
                sortValue: ({ location }) => location.storageCondition ?? "",
                render: ({ location }) =>
                  location.storageCondition ? <Ellipsis value={location.storageCondition} /> : "—"
              },
              {
                key: "equipmentCode",
                label: t("locations.equipment"),
                sortable: true,
                sortValue: ({ location }) => location.equipmentCode ?? "",
                render: ({ location }) =>
                  location.equipmentCode ? (
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                      <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                        {location.equipmentCode}
                      </Box>
                      {location.equipmentStatus && <RetentionStatus value={location.equipmentStatus} />}
                    </Stack>
                  ) : (
                    "—"
                  )
              },
              {
                key: "grid",
                label: t("locations.grid"),
                render: ({ location }) =>
                  location.gridRows && location.gridColumns ? (
                    <Box component="span" sx={numericStyle}>
                      {`${location.gridRows} × ${location.gridColumns}`}
                    </Box>
                  ) : (
                    "—"
                  )
              },
              {
                key: "occupiedCount",
                label: t("locations.occupied"),
                numeric: true,
                sortable: true,
                sortValue: ({ location }) => location.occupiedCount,
                render: ({ location }) => location.occupiedCount
              },
              {
                key: "isActive",
                label: t("fields.status"),
                sortable: true,
                sortValue: ({ location }) => (location.isActive ? "Active" : "Inactive"),
                render: ({ location }) => <RetentionStatus value={location.isActive ? "Active" : "Inactive"} />
              },
              {
                key: "label",
                label: t("fields.label"),
                render: ({ location }) => (
                  <PrintLabelButton
                    target={{
                      entityType: "StorageLocation",
                      entityId: location.id,
                      code: location.code,
                      displayName: `${location.code} — ${location.name}`
                    }}
                  />
                )
              }
            ]}
            rowActions={locationsRead.stale ? undefined : 
              canManage
                ? ({ location }) => [
                    ...(location.isActive && location.level !== "Box"
                      ? [
                          {
                            label: t("locations.addChild"),
                            onClick: () => setEditState({ mode: "create", parent: location })
                          }
                        ]
                      : []),
                    {
                      label: t("locations.edit"),
                      onClick: () => setEditState({ mode: "edit", location })
                    },
                    location.isActive
                      ? {
                          label: t("locations.deactivate"),
                          danger: true,
                          onClick: () => {
                            setDeactivateReason("");
                            setDeactivateTarget(location);
                          }
                        }
                      : {
                          label: t("locations.reactivate"),
                          onClick: () => setReactivateTarget(location)
                        }
                  ]
                : undefined
            }
          />
        </Box>
      )}

      {editState && (
        <LocationDialog
          state={editState}
          sections={sectionsRead.result?.data ?? []}
          equipment={equipmentRead.result?.data ?? []}
          equipmentAvailable={canReadEquipment && !equipmentRead.result?.error}
          equipmentLoadFailed={canReadEquipment && Boolean(equipmentRead.result?.error)}
          close={() => setEditState(undefined)}
          changed={() => {
            setEditState(undefined);
            reload();
          }}
        />
      )}

      {deactivateTarget && (
        <RetentionForm
          destructive
          dirty={deactivateReason !== ""}
          title={t("locations.deactivateTitle", { code: deactivateTarget.code })}
          submitLabel={t("locations.deactivate")}
          close={() => setDeactivateTarget(undefined)}
          submit={async () => {
            await retentionService.deactivateLocation(
              deactivateTarget.id,
              deactivateTarget.version,
              deactivateReason.trim() || null
            );
            setDeactivateTarget(undefined);
            reload();
          }}
        >
          <Stack spacing={2}>
            <Alert severity="warning">{t("locations.deactivateConfirm", { name: deactivateTarget.name })}</Alert>
            <TextField
              label={t("fields.reasonOptional")}
              value={deactivateReason}
              onChange={(e) => setDeactivateReason(e.target.value)}
            />
          </Stack>
        </RetentionForm>
      )}

      <ConfirmationDialog
        open={Boolean(reactivateTarget)}
        title={t("locations.reactivate")}
        message={reactivateTarget ? t("locations.reactivateConfirm", { name: reactivateTarget.name }) : ""}
        loading={actionBusy}
        onCancel={() => setReactivateTarget(undefined)}
        onConfirm={async () => {
          if (!reactivateTarget) return;
          setActionBusy(true);
          setActionError(null);
          try {
            await retentionService.reactivateLocation(reactivateTarget.id, reactivateTarget.version);
            setReactivateTarget(undefined);
            reload();
          } catch (err) {
            const msg = serverMessage(err) ?? t("saveError");
            setActionError(msg);
            toast.error(msg);
            setReactivateTarget(undefined);
          } finally {
            setActionBusy(false);
          }
        }}
      />
    </LabPage>
  );
}
