import { useCallback, useMemo, useState } from "react";
import { Alert, Button, Checkbox, FormControlLabel, Stack, TextField, Box, Typography } from "@mui/material";
import { toast } from "sonner";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { ItemService } from "../laboratoryConfiguration/items/services/ItemService";
import type { Item } from "../laboratoryConfiguration/items/services/ItemService";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionBases, retentionService, sampleCategories } from "../../services/retentionService";
import type { RetentionBasis, RetentionRuleDto, RetentionSampleCategory } from "../../services/retentionService";
import { Choice, Ellipsis, numericStyle, ReadState, RetentionForm, RetentionStatus } from "./RetentionFields";
import { useRetentionRead } from "./useRetentionRead";
import { useReturnFocus } from "../stability/useReturnFocus";
import { pageHeading } from "./pageAddress";
import { useStabilityRead } from "../stability/useStabilityRead";
import { RecordFacts } from "../stability/recordContext";
import type { Fact } from "../stability/recordContext";

type RuleEditState = { mode: "create" } | { mode: "edit"; rule: RetentionRuleDto };

function RuleDialog({
  state,
  sections,
  items,
  facts,
  close,
  changed
}: {
  state: RuleEditState;
  sections: { sectionId: number; sectionName: string }[];
  items: Item[];
  /** The rule being edited, in words. */
  facts: Fact[];
  close: () => void;
  changed: () => void;
}) {
  const { t } = useTranslation("retention");
  const isEdit = state.mode === "edit";
  const [sectionId, setSectionId] = useState(() =>
    isEdit ? String(state.rule.sectionId) : sections.length === 1 ? String(sections[0].sectionId) : ""
  );
  const [category, setCategory] = useState<RetentionSampleCategory>(() =>
    isEdit ? state.rule.category : "FinishedProduct"
  );
  const [itemId, setItemId] = useState(() => (isEdit && state.rule.itemId !== null ? String(state.rule.itemId) : ""));
  const [basis, setBasis] = useState<RetentionBasis>(() => (isEdit ? state.rule.basis : "MonthsAfterReceipt"));
  const [months, setMonths] = useState(() => (isEdit ? String(state.rule.months) : "12"));
  const [isActive, setIsActive] = useState(() => (isEdit ? state.rule.isActive : true));

  const categoryItems = useMemo(() => items.filter((item) => item.category === category), [items, category]);
  const parsedMonths = Number(months);
  const validMonths = Number.isInteger(parsedMonths) && parsedMonths >= 1 && parsedMonths <= 600;
  const entries = [sectionId, category, itemId, basis, months, String(isActive)].join("\u0000");
  const [openingEntries] = useState(entries);

  return (
    <RetentionForm
      title={t(isEdit ? "rules.editTitle" : "rules.newTitle")}
      submitLabel={t(isEdit ? "rules.updateRule" : "rules.createRule")}
      close={close}
      dirty={entries !== openingEntries}
      disabled={(!isEdit && !sectionId) || !validMonths}
      submit={async () => {
        if (isEdit) {
          await retentionService.updateRule(state.rule.id, state.rule.version, {
            basis,
            months: parsedMonths,
            isActive
          });
        } else {
          await retentionService.createRule({
            sectionId: Number(sectionId),
            category,
            itemId: itemId ? Number(itemId) : null,
            basis,
            months: parsedMonths,
            isActive
          });
        }
        changed();
      }}
    >
      <Stack spacing={2}>
        {isEdit && <RecordFacts facts={facts} />}
        {!isEdit && (
          <>
            <Choice
              label={t("fields.section")}
              value={sectionId}
              onChange={setSectionId}
              items={sections.map((s) => ({ value: String(s.sectionId), label: s.sectionName }))}
            />
            <Choice
              label={t("rules.category")}
              value={category}
              onChange={(val) => {
                const found = sampleCategories.find((c) => c === val);
                if (found) {
                  setCategory(found);
                  setItemId("");
                }
              }}
              items={sampleCategories.map((c) => ({
                value: c,
                label: t(`common:sampleCategoryFull.${c}`, { defaultValue: c })
              }))}
            />
            <Choice
              optional
              label={t("rules.itemOverride")}
              value={itemId}
              onChange={setItemId}
              items={categoryItems.map((i) => ({ value: String(i.id), label: `${i.code} · ${i.name}` }))}
            />
          </>
        )}
        <Choice
          label={t("rules.basis")}
          value={basis}
          onChange={(val) => {
            const found = retentionBases.find((b) => b === val);
            if (found) setBasis(found);
          }}
          items={retentionBases.map((b) => ({
            value: b,
            label: t(`rules.bases.${b}`)
          }))}
        />
        <TextField
          required
          type="number"
          label={t("rules.months")}
          value={months}
          onChange={(e) => setMonths(e.target.value)}
          helperText={t("rules.monthsHelp")}
          slotProps={{ htmlInput: { min: 1, max: 600, step: 1 } }}
        />
        <FormControlLabel
          control={<Checkbox checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />}
          label={t("rules.active")}
        />
      </Stack>
    </RetentionForm>
  );
}

export function RulesPage() {
  const { t } = useTranslation("retention");
  const [sectionFilter, setSectionFilter] = useState("");
  const [editState, setEditState] = useState<RuleEditState>();
  const [recalcRule, setRecalcRule] = useState<RetentionRuleDto>();
  const [recalcReason, setRecalcReason] = useState("");

  const loadRules = useCallback(
    (signal: AbortSignal) =>
      retentionService.listRules(sectionFilter ? Number(sectionFilter) : undefined, signal),
    [sectionFilter]
  );
  const loadSections = useCallback((signal: AbortSignal) => laboratorySectionService.getMySections(signal), []);
  const loadItems = useCallback((signal: AbortSignal) => ItemService.getAll(signal), []);

  const rulesRead = useStabilityRead(loadRules);
  const focus = useReturnFocus(rulesRead.stale, pageHeading);
  const reload = () => {
    rulesRead.retry();
    focus.restore();
  };
  const sectionsRead = useRetentionRead(loadSections);
  const itemsRead = useRetentionRead(loadItems);

  const sectionNames = useMemo(
    () => new Map((sectionsRead.result?.data ?? []).map((s) => [s.sectionId, s.sectionName])),
    [sectionsRead.result?.data]
  );
  const itemNames = useMemo(
    () => new Map((itemsRead.result?.data ?? []).map((i) => [i.id, `${i.code} · ${i.name}`])),
    [itemsRead.result?.data]
  );

  const outageSources = [
    ...(sectionsRead.result?.error ? [t("fields.section")] : []),
    ...(itemsRead.result?.error ? [t("register.item")] : [])
  ];

  const ruleFacts = (rule: RetentionRuleDto): Fact[] => [
    { label: t("fields.section"), value: sectionNames.get(rule.sectionId) ?? `#${rule.sectionId}` },
    { label: t("rules.category"), value: t(`common:sampleCategoryFull.${rule.category}`, { defaultValue: rule.category }) },
    { label: t("register.item"), value: rule.itemId === null ? t("rules.allItemsInCategory") : (itemNames.get(rule.itemId) ?? `#${rule.itemId}`) },
    { label: t("rules.basis"), value: t(`rules.bases.${rule.basis}`) },
    { label: t("rules.months"), value: t("rules.monthsValue", { count: rule.months }) }
  ];

  return (
    <LabPage
      title={t("rules.title")}
      subtitle={t("rules.subtitle")}
      actions={
        <Box component="span" onFocusCapture={focus.onFocusCapture}>
          <Button variant="contained" onClick={() => setEditState({ mode: "create" })}>
            {t("rules.newButton")}
          </Button>
        </Box>
      }
      filters={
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
      }
    >
      <PartialOutageBanner
        sources={outageSources}
        onRetry={() => {
          sectionsRead.retry();
          itemsRead.retry();
        }}
      />

      {rulesRead.error !== undefined && <ReadState error={rulesRead.error} retry={rulesRead.retry} />}
      {rulesRead.stale && rulesRead.loading && (
        <Typography variant="body2" role="status">{t("record.updating")}</Typography>
      )}
      {(rulesRead.data !== undefined || rulesRead.error === undefined) && (
        <Box aria-busy={rulesRead.loading || undefined} onFocusCapture={focus.onFocusCapture}>
          <RegisterTable<RetentionRuleDto>
            label={t("rules.title")}
            tableKey="retention.rules"
            rows={rulesRead.data ?? []}
            loading={!rulesRead.data}
            getRowId={(row) => row.id}
            empty={{ title: t("rules.empty") }}
            columns={[
              {
                key: "sectionId",
                label: t("fields.section"),
                sortable: true,
                sortValue: (row) => sectionNames.get(row.sectionId) ?? `#${row.sectionId}`,
                render: (row) => sectionNames.get(row.sectionId) ?? `#${row.sectionId}`
              },
              {
                key: "category",
                label: t("rules.category"),
                sortable: true,
                render: (row) => t(`common:sampleCategoryFull.${row.category}`, { defaultValue: row.category })
              },
              {
                key: "itemId",
                label: t("rules.itemOverride"),
                sortable: true,
                sortValue: (row) =>
                  row.itemId === null ? t("rules.allItemsInCategory") : (itemNames.get(row.itemId) ?? `#${row.itemId}`),
                render: (row) =>
                  row.itemId === null ? (
                    t("rules.allItemsInCategory")
                  ) : (
                    <Ellipsis value={itemNames.get(row.itemId) ?? `#${row.itemId}`} />
                  )
              },
              {
                key: "basis",
                label: t("rules.basis"),
                sortable: true,
                render: (row) => t(`rules.bases.${row.basis}`)
              },
              {
                key: "months",
                label: t("rules.months"),
                numeric: true,
                nowrap: true,
                sortable: true,
                sortValue: (row) => row.months,
                render: (row) => (
                  <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>
                    {t("rules.monthsValue", { count: row.months })}
                  </Box>
                )
              },
              {
                key: "isActive",
                label: t("fields.status"),
                sortable: true,
                sortValue: (row) => (row.isActive ? "Active" : "Inactive"),
                render: (row) => <RetentionStatus value={row.isActive ? "Active" : "Inactive"} />
              }
            ]}
            rowActions={rulesRead.stale ? undefined : (row) => [
              {
                label: t("rules.edit"),
                onClick: () => setEditState({ mode: "edit", rule: row })
              },
              {
                label: t("rules.recalculate"),
                onClick: () => {
                  setRecalcReason("");
                  setRecalcRule(row);
                }
              }
            ]}
          />
        </Box>
      )}

      {editState && (
        <RuleDialog
          state={editState}
          sections={sectionsRead.result?.data ?? []}
          items={itemsRead.result?.data ?? []}
          facts={editState.mode === "edit" ? ruleFacts(editState.rule) : []}
          close={() => setEditState(undefined)}
          changed={() => {
            setEditState(undefined);
            reload();
          }}
        />
      )}

      {recalcRule && (
        <RetentionForm
          title={t("rules.recalculateTitle")}
          submitLabel={t("rules.recalculate")}
          close={() => setRecalcRule(undefined)}
          dirty={recalcReason !== ""}
          disabled={!recalcReason.trim()}
          submit={async () => {
            const updated = await retentionService.recalculateRule(
              recalcRule.id,
              recalcRule.version,
              recalcReason.trim()
            );
            toast.success(t("rules.recalculatedToast", { count: updated }));
            setRecalcRule(undefined);
            reload();
          }}
        >
          <Stack spacing={2}>
            <RecordFacts facts={ruleFacts(recalcRule)} />
            <Alert severity="info">{t("rules.recalculateHelp")}</Alert>
            <TextField
              required
              multiline
              rows={2}
              label={t("fields.reason")}
              value={recalcReason}
              onChange={(e) => setRecalcReason(e.target.value)}
            />
          </Stack>
        </RetentionForm>
      )}
    </LabPage>
  );
}
