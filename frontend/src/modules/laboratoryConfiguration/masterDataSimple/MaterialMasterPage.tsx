import { useState, useMemo, useCallback, useRef } from "react";
import { Box, Button, TextField, Stack, Paper, Skeleton, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CategoryOutlinedIcon from "@mui/icons-material/CategoryOutlined";
import ContentPasteIcon from "@mui/icons-material/ContentPaste";
import { toast } from "sonner";
import { LabPage, RegisterTable } from "../../../components/lab";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { LoadErrorAlert, LoadFailuresAlert } from "../../../components/LoadErrorAlert";
import { PastePreviewDialog } from "../../../components/entry/PastePreviewDialog";
import { PendingBatchList } from "../../../components/entry/PendingBatchList";
import { getErrorMessage } from "../../../utils/errorMessage";
import { useTranslation } from "../../../i18n";
import { useLaboratorySections } from "../../../hooks/useLaboratorySections";
import { MediaStatusTabs } from "../media/components/MediaStatusTabs";
import { RegisterFilterBar } from "../shared/RegisterFilterBar";
import { MaterialMasterService, type MaterialMasterEntry, type MaterialMasterCategory } from "./services/MaterialMasterService";
import { ChangeMaterialMasterCodeDialog } from "./ChangeMaterialMasterCodeDialog";
import { MaterialCategoriesDialog } from "./MaterialCategoriesDialog";
import { CATEGORY_OPTIONS } from "./materials/materialOptions";
import { materialTable } from "./materials/materialTable";
import { useMaterialPaste } from "./materials/useMaterialPaste";
import { MaterialEntryDialog } from "./materials/MaterialEntryDialog";
import { useMaterialLists } from "./materials/useMaterialLists";

export { CATEGORY_OPTIONS, MATERIAL_UNITS } from "./materials/materialOptions";

type StatusTab = "ALL" | "ACTIVE" | "INACTIVE";

interface MaterialMasterPageProps {
  // Limits the page to these categories (a Master Testing Materials tab); all categories when omitted.
  categories?: MaterialMasterCategory[];
  // Hosted in the Master Testing Materials page, which has the title.
  embedded?: boolean;
}

export function MaterialMasterPage({ categories, embedded }: MaterialMasterPageProps = {}) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const { sections, sectionName, error: sectionsFailed, reload: reloadSections } = useLaboratorySections();
  const { entries, mySections, materialCategories, failures, loading, error, reload } = useMaterialLists();
  const categoryOptions = useMemo(
    () =>
      (categories ? CATEGORY_OPTIONS.filter((c) => categories.includes(c.value)) : CATEGORY_OPTIONS).map((c) => ({
        value: c.value,
        label: t(`materialMaster.categories.${c.value}`, { defaultValue: c.label })
      })),
    [categories, t]
  );

  const [categoriesOpen, setCategoriesOpen] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusTab, setStatusTab] = useState<StatusTab>("ACTIVE");
  const [sectionFilter, setSectionFilter] = useState("");

  // Create / edit window: a new key for every opening, so nothing is carried over.
  const [dialog, setDialog] = useState<{ opening: number; entry: MaterialMasterEntry | null; open: boolean } | null>(null);
  const openDialog = (entry: MaterialMasterEntry | null) =>
    setDialog((d) => ({ opening: (d?.opening ?? 0) + 1, entry, open: true }));
  const closeDialog = useCallback(() => setDialog((d) => d && { ...d, open: false }), []);

  // Activate / Deactivate confirmation
  const [entryToToggle, setEntryToToggle] = useState<MaterialMasterEntry | null>(null);
  const [togglingActive, setTogglingActive] = useState(false);
  // After a confirmed change the row may leave the tab; focus then goes to the selected status tab.
  const statusTabsRef = useRef<HTMLDivElement | null>(null);
  const focusTabsRef = useRef(false);
  const focusTabsIfDone = () => {
    if (!focusTabsRef.current) return;
    focusTabsRef.current = false;
    statusTabsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"], [role="combobox"]')?.focus();
  };

  // Signed code change (entries with stock)
  const [entryToRecode, setEntryToRecode] = useState<MaterialMasterEntry | null>(null);

  const {
    pasteBarOpen, setPasteBarOpen, pastePreviewCells, pendingEntries, savingBatch, batchError, pastePlan, pendingColumns,
    previewGuard, pendingGuard, handlePasteInput, handleAcceptPaste, removePendingRow, saveEntriesBatch
  } = useMaterialPaste({
    entries: entries ?? [],
    categoryOptions,
    categories,
    materialCategories,
    mySections,
    windowOpen: Boolean(dialog?.open) || categoriesOpen || Boolean(entryToToggle) || Boolean(entryToRecode),
    onSaved: reload
  });

  // What each window has typed and not saved.
  const [entryDirty, setEntryDirty] = useState(false);
  const [codeDirty, setCodeDirty] = useState(false);
  const [categoryDirty, setCategoryDirty] = useState(false);
  const dirty = entryDirty || codeDirty || categoryDirty || pendingEntries.length > 0 || pastePreviewCells !== null;

  const handleConfirmToggleActive = async () => {
    if (!entryToToggle || togglingActive) return;
    const nextActive = !entryToToggle.isActive;
    setTogglingActive(true);
    try {
      await MaterialMasterService.setActive(entryToToggle.id, nextActive);
      toast.success(
        nextActive
          ? t("materialMaster.toggledToast_activated", { code: entryToToggle.code })
          : t("materialMaster.toggledToast_deactivated", { code: entryToToggle.code })
      );
      focusTabsRef.current = true;
      setEntryToToggle(null);
      await reload();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t("materialMaster.toggleError")));
    } finally {
      setTogglingActive(false);
    }
  };

  const resolveSectionDisplay = (secId: number, secNameProp?: string) =>
    secNameProp || sectionName(secId) || t("materialMaster.sectionFallback", { id: secId });
  const categoryLabel = (category: MaterialMasterCategory) =>
    t(`materialMaster.categories.${category}`, { defaultValue: category });

  // Everything but the status, so each status tab can show its own count.
  const matching = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return (entries ?? [])
      .filter((entry) => {
        if (categories && !categories.includes(entry.category)) return false;
        if (q && ![entry.code, entry.name, entry.grade, entry.source].some((v) => v?.toLowerCase().includes(q))) return false;
        if (categoryFilter && entry.category !== categoryFilter) return false;
        return !sectionFilter || String(entry.sectionId) === sectionFilter;
      })
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.code.localeCompare(b.code) || a.name.localeCompare(b.name));
  }, [entries, categories, searchQuery, categoryFilter, sectionFilter]);
  const visible = useMemo(
    () => matching.filter((e) => statusTab === "ALL" || e.isActive === (statusTab === "ACTIVE")),
    [matching, statusTab]
  );
  const activeCount = matching.filter((e) => e.isActive).length;
  const countOf = (n: number) => (entries === null ? null : n);

  const bigTarget = { fontWeight: 600, textTransform: "none", minHeight: { xs: 44, sm: undefined } } as const;
  const addButton = (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => openDialog(null)} fullWidth={isPhone} sx={bigTarget}>
      {t("materialMaster.addEntry")}
    </Button>
  );

  // One column on a phone, so the buttons share both edges with the cards below.
  const pageActions = (
    <Box sx={{ display: "flex", flexDirection: isPhone ? "column" : "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 1, width: isPhone ? "100%" : "auto" }}>
      {(!categories || categories.includes("Other")) && (
        <Button variant="outlined" startIcon={<CategoryOutlinedIcon />} onClick={() => setCategoriesOpen(true)} sx={bigTarget}>
          {t("materialMaster.materialCategoriesButton")}
        </Button>
      )}
      <Button
        variant="outlined"
        startIcon={<ContentPasteIcon />}
        aria-expanded={pasteBarOpen}
        onClick={() => setPasteBarOpen((v) => !v)}
        sx={bigTarget}
      >
        {t("materialMaster.pasteEntries")}
      </Button>
      {addButton}
    </Box>
  );

  const columnLabels = pastePlan.columns.map((c) => c.label).join(", ");
  const ownerNote = mySections.length === 1
    ? t("materialMaster.pasteHelperOwnerNote", { sectionName: mySections[0].sectionName })
    : "";
  const pasteHelperText = t("materialMaster.pasteHelperBase", { columns: columnLabels, ownerNote });

  const { tableColumns, renderPhoneCard } = materialTable({
    t,
    categoryLabel,
    resolveSectionDisplay,
    // Only an "Other" entry has a material category.
    showMaterialCategory: !categories || categories.includes("Other")
  });

  const rowActions = (entry: MaterialMasterEntry) => [
    { label: t("common.edit"), onClick: () => openDialog(entry), disabled: !entry.canEdit },
    ...(entry.hasStock ? [{ label: t("materialMaster.changeCodeAction"), onClick: () => setEntryToRecode(entry), disabled: !entry.canEdit }] : []),
    entry.isActive
      ? { label: t("common.deactivate"), onClick: () => setEntryToToggle(entry), danger: true, disabled: !entry.canEdit }
      : { label: t("common.activate"), onClick: () => setEntryToToggle(entry), disabled: !entry.canEdit }
  ];

  const filtered = Boolean(searchQuery.trim() || categoryFilter || sectionFilter);
  const firstLoad = entries === null;

  const toolbar = (
    <Box sx={{ p: 1.5, borderBottom: "1px solid", borderColor: "divider", bgcolor: "background.paper" }}>
      <RegisterFilterBar
        search={searchQuery}
        onSearch={setSearchQuery}
        searchLabel={t("materialMaster.searchPlaceholder")}
        selects={[
          {
            label: t("materialMaster.categoryFilterLabel"),
            value: categoryFilter,
            allLabel: t("materialMaster.allCategories"),
            options: categoryOptions,
            onChange: setCategoryFilter
          },
          {
            label: t("materialMaster.ownerLabLabel"),
            value: sectionFilter,
            allLabel: t("materialMaster.allLabs"),
            options: sections.map((s) => ({ value: String(s.sectionId), label: s.sectionName })),
            onChange: setSectionFilter
          }
        ]}
        resultCount={firstLoad ? null : visible.length}
        onRefresh={() => void reload()}
        refreshing={loading}
        onReset={filtered ? () => { setSearchQuery(""); setCategoryFilter(""); setSectionFilter(""); } : undefined}
      />
    </Box>
  );

  const failedLists = [
    ...(failures.includes("mySections") ? [t("materialMaster.lists.mySections")] : []),
    ...(sectionsFailed ? [t("materialMaster.lists.sections")] : []),
    ...(failures.includes("categories") ? [t("materialMaster.lists.categories")] : [])
  ];
  const retryLists = () => {
    void reload();
    if (sectionsFailed) reloadSections();
  };

  return (
    <LabPage
      title={t("materialMaster.title")}
      actions={pageActions}
      embedded={embedded}
      kpis={
        firstLoad && loading ? (
          <Skeleton variant="rounded" height={36} sx={{ maxWidth: 320 }} />
        ) : (
          <Box ref={statusTabsRef}>
            <MediaStatusTabs<StatusTab>
              value={statusTab}
              onChange={setStatusTab}
              ariaLabel={t("materialMaster.tabs.aria")}
              selectAriaLabel={t("materialMaster.tabs.aria")}
              options={[
                { key: "ALL", label: t("materialMaster.tabs.all"), count: countOf(matching.length) },
                { key: "ACTIVE", label: t("common.active"), count: countOf(activeCount) },
                { key: "INACTIVE", label: t("common.inactive"), count: countOf(matching.length - activeCount) }
              ]}
            />
          </Box>
        )
      }
    >
      <DraftGuard dirty={dirty} />
      {error && <LoadErrorAlert message={error} onRetry={() => void reload()} />}
      <LoadFailuresAlert failed={failedLists} onRetry={retryLists} />

      {pasteBarOpen && (
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
            <TextField
              autoFocus
              size="small"
              fullWidth
              label={t("materialMaster.pasteLabel")}
              placeholder={t("materialMaster.pastePlaceholder", { columns: columnLabels })}
              value=""
              onChange={() => {}}
              onPaste={handlePasteInput}
              helperText={pasteHelperText}
            />
            <Button onClick={() => setPasteBarOpen(false)} sx={{ textTransform: "none", flexShrink: 0, minHeight: { xs: 44, sm: undefined } }}>
              {t("common.close")}
            </Button>
          </Stack>
        </Paper>
      )}

      <PendingBatchList
        title={t("materialMaster.pendingTitle", { count: pendingEntries.length })}
        subtitle={t("materialMaster.pendingSubtitle", { count: pendingEntries.length })}
        ariaLabel={t("materialMaster.pendingAria")}
        columns={pendingColumns}
        rows={pendingEntries}
        getRowKey={(r, i) => `${r.code}-${i}`}
        getRowLabel={(r) => (r.name ? `${r.code} (${r.name})` : r.code)}
        saving={savingBatch}
        error={batchError}
        onSave={saveEntriesBatch}
        onDiscard={pendingGuard.requestClose}
        onRemoveRow={removePendingRow}
      />

      {!(error && firstLoad) && (
        <RegisterTable
          toolbar={toolbar}
          columns={tableColumns}
          rows={visible}
          getRowId={(entry) => entry.id}
          rowActionsLabel={(entry) => entry.code}
          loading={loading && firstLoad}
          onRowClick={(entry) => { if (entry.canEdit) openDialog(entry); }}
          rowActions={rowActions}
          renderPhoneCard={renderPhoneCard}
          empty={
            filtered || (entries?.length ?? 0) > 0
              ? { title: t("materialMaster.emptyFilteredTitle"), description: t("materialMaster.emptyFilteredDesc") }
              : { title: t("materialMaster.emptyTitle"), description: t("materialMaster.emptyDesc"), action: addButton }
          }
        />
      )}

      {dialog && (
        <MaterialEntryDialog
          key={dialog.opening}
          open={dialog.open}
          entry={dialog.entry}
          categoryOptions={categoryOptions}
          materialCategories={materialCategories}
          mySections={mySections}
          sections={sections}
          failedLists={failedLists}
          categoriesFailed={failures.includes("categories")}
          onRetryLists={retryLists}
          onClose={closeDialog}
          onSaved={() => void reload()}
          onDirtyChange={setEntryDirty}
        />
      )}

      <ChangeMaterialMasterCodeDialog
        open={Boolean(entryToRecode)}
        entry={entryToRecode}
        categoryPrefix={materialCategories.find((c) => c.id === entryToRecode?.materialCategoryId)?.codePrefix}
        onClose={() => setEntryToRecode(null)}
        onSuccess={() => { toast.success(t("materialMaster.codeChangedToast")); void reload(); }}
        onDirtyChange={setCodeDirty}
      />

      <MaterialCategoriesDialog
        open={categoriesOpen}
        sections={sections}
        onClose={() => setCategoriesOpen(false)}
        onChanged={() => void reload()}
        onDirtyChange={setCategoryDirty}
      />

      <ConfirmationDialog
        open={Boolean(entryToToggle)}
        title={entryToToggle?.isActive ? t("materialMaster.deactivateTitle") : t("materialMaster.activateTitle")}
        message={
          entryToToggle?.isActive
            ? t("materialMaster.deactivateMessage", { code: entryToToggle.code, name: entryToToggle.name })
            : t("materialMaster.activateMessage", { code: entryToToggle?.code ?? "", name: entryToToggle?.name ?? "" })
        }
        destructive={entryToToggle?.isActive}
        loading={togglingActive}
        confirmText={togglingActive ? t("materialMaster.saving") : entryToToggle?.isActive ? t("common.deactivate") : t("common.activate")}
        onConfirm={() => void handleConfirmToggleActive()}
        onCancel={() => { if (!togglingActive) setEntryToToggle(null); }}
        onClosed={focusTabsIfDone}
      />

      {pastePreviewCells && (
        <PastePreviewDialog
          open
          plan={pastePlan}
          cells={pastePreviewCells}
          onAccept={handleAcceptPaste}
          onCancel={previewGuard.requestClose}
        />
      )}
      {previewGuard.confirmation}
      {pendingGuard.confirmation}
    </LabPage>
  );
}
