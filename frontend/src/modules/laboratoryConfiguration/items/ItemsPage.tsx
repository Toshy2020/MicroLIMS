import { useState } from "react";
import { Alert, Box, Button, Collapse, FormControl, MenuItem, Select, Stack, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import TuneIcon from "@mui/icons-material/Tune";
import { ChangeReasonDialog } from "../../../components/config/ChangeReasonDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { FilterBar, LabPage, PartialOutageBanner, RegisterTable } from "../../../components/lab";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import { useTranslation } from "../../../i18n";
import { AddItemDialog } from "./components/AddItemDialog";
import { UnmappedPreparationConfigurations } from "./components/UnmappedPreparationConfigurations";
import { ITEM_ALLOWED_CATEGORIES } from "./itemRegisterHelpers";
import { buildItemRegisterColumns, ItemPhoneCard } from "./ItemRegisterColumns";
import { ItemRegisterTabs } from "./ItemRegisterTabs";
import { ITEMS_BASE_PATH, ITEMS_DEFAULT_COLUMNS, ITEMS_TABLE_KEY, useItemsRegisterState } from "./useItemsRegisterState";
import { useNavigate } from "react-router-dom";

export function ItemsPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const s = useItemsRegisterState();

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersPanelEl, setFiltersPanelEl] = useState<HTMLDivElement | null>(null);

  const columns = buildItemRegisterColumns(t, s.currentListUrl);
  const showLoadError = Boolean(s.loadError && !s.hasLoaded);
  const isLoadingFirst = s.loading && !s.hasLoaded;
  const filtersActive =
    s.items.length > 0 && (Boolean(s.searchQuery.trim()) || s.statusTab !== "all" || s.categoryFilter !== "ALL");

  const categorySelectControl = (
    <FormControl size="small" sx={{ minWidth: { xs: "100%", sm: 180 } }}>
      <Select
        value={s.categoryFilter}
        onChange={(e) => s.tableState.setFilter("category", e.target.value === "ALL" ? "" : e.target.value)}
        inputProps={{ "aria-label": t("itemsRegister.categoryFilterLabel") }}
        renderValue={(val) =>
          val === "ALL"
            ? t("itemsRegister.categoryFilterAll")
            : `${t("itemsRegister.categoryFilterLabel")}: ${t(`items.categories.${val}`, { defaultValue: val })}`
        }
        sx={{ minHeight: { xs: 44, sm: undefined } }}
      >
        <MenuItem value="ALL">{t("itemsRegister.categoryFilterAll")}</MenuItem>
        {ITEM_ALLOWED_CATEGORIES.map((cat) => (
          <MenuItem key={cat} value={cat}>
            {t(`items.categories.${cat}`)}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );

  return (
    <>
      <LabPage
        title={t("items.page.title")}
        actions={
          s.canManage ? (
            <Stack direction="row" spacing={1} sx={{ width: { xs: "100%", sm: "auto" } }}>
              <Button
                ref={s.newFromExistingRef}
                variant="outlined"
                startIcon={<ContentCopyIcon />}
                onClick={s.handleOpenAddFromExisting}
                sx={{ textTransform: "none", fontWeight: 600, whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined }, flex: { xs: "1 1 auto", sm: "0 0 auto" } }}
              >
                {t("items.page.newFromExisting")}
              </Button>
              <Button
                ref={s.addButtonRef}
                variant="contained"
                startIcon={<AddIcon />}
                onClick={s.handleOpenAdd}
                sx={{ textTransform: "none", fontWeight: 600, whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined }, flex: { xs: "1 1 auto", sm: "0 0 auto" } }}
              >
                {t("items.page.addItem")}
              </Button>
            </Stack>
          ) : null
        }
        kpis={
          <ItemRegisterTabs
            statusTab={s.statusTab}
            counts={s.counts}
            isPhone={isPhone}
            loading={isLoadingFirst}
            hideTabs={showLoadError}
            tabsRef={s.statusTabsRef}
            onStatusChange={s.setStatusTab}
          />
        }
      >
        <DraftGuard dirty={s.anyDirty} guardSearch={false} />
        {s.message && (
          <Alert severity={s.message.ok ? "success" : "error"} onClose={() => s.setMessage(null)}>
            {s.message.text}
          </Alert>
        )}
        {s.canManage && (
          <UnmappedPreparationConfigurations
            onOpenItem={(itemId) =>
              navigate(`${ITEMS_BASE_PATH}/${itemId}?tab=preparation`, { state: { from: s.currentListUrl } })
            }
          />
        )}
        {s.refreshFailed && (
          <PartialOutageBanner sources={[t("itemsRegister.outageItems")]} onRetry={s.loadItems} />
        )}
        {showLoadError && s.loadError && (
          <LoadErrorAlert message={s.loadError} onRetry={s.loadItems} />
        )}

        {!showLoadError && (
          <RegisterTable
            tableKey={ITEMS_TABLE_KEY}
            tableState={s.tableState}
            toolbar={
              <TableToolbar
                tableKey={ITEMS_TABLE_KEY}
                tableState={s.tableState}
                showSearch={false}
                defaultColumns={ITEMS_DEFAULT_COLUMNS}
              >
                <FilterBar
                  embedded
                  search={s.searchQuery}
                  onSearch={s.tableState.setSearch}
                  placeholder={t("itemsRegister.searchPlaceholder")}
                  searchAriaLabel={t("itemsRegister.searchAria")}
                  resultCount={s.visibleItems.length}
                  loading={s.loading}
                  refreshing={s.loading}
                  onRefresh={s.loadItems}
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
                      {t("itemsRegister.filtersButton")}
                    </Button>
                  ) : (
                    categorySelectControl
                  )}
                </FilterBar>
                {isPhone && (
                  <Collapse in={filtersOpen}>
                    <Stack spacing={1.5} sx={{ pt: 1.5 }}>
                      {categorySelectControl}
                      <Box ref={setFiltersPanelEl} />
                    </Stack>
                  </Collapse>
                )}
              </TableToolbar>
            }
            columns={columns}
            rows={s.visibleItems}
            getRowId={(item) => item.id}
            rowActionsLabel={(item) => item.code}
            loading={isLoadingFirst}
            onRowClick={(item) => s.openRecord(item)}
            renderPhoneCard={(item, menuButton) => (
              <ItemPhoneCard item={item} menuButton={menuButton} currentListUrl={s.currentListUrl} t={t} />
            )}
            rowActions={(item) =>
              s.canManage
                ? [
                    { label: t("itemsRegister.rowActions.edit"), onClick: (anchor) => s.handleOpenEdit(item, anchor) },
                    {
                      label: item.isActive ? t("itemsRegister.rowActions.freeze") : t("itemsRegister.rowActions.unfreeze"),
                      onClick: (anchor) => s.handleToggleFreezeItem(item, anchor),
                      danger: item.isActive
                    },
                    { label: t("itemsRegister.rowActions.delete"), onClick: (anchor) => s.handleDeleteItem(item, anchor), danger: true }
                  ]
                : []
            }
            empty={
              filtersActive
                ? {
                    title: t("itemsRegister.emptyTitle"),
                    description: t("itemsRegister.emptyFilteredDesc"),
                    action: (
                      <Button
                        variant="outlined"
                        onClick={s.clearFilters}
                        sx={{ minHeight: { xs: 44, sm: undefined }, textTransform: "none" }}
                      >
                        {t("itemsRegister.clearFilters")}
                      </Button>
                    )
                  }
                : {
                    title: t("itemsRegister.emptyTitle"),
                    description: t("itemsRegister.emptyDesc"),
                    action: s.canManage ? (
                      <Button variant="contained" startIcon={<AddIcon />} onClick={s.handleOpenAdd} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                        {t("items.page.addItem")}
                      </Button>
                    ) : undefined
                  }
            }
          />
        )}
      </LabPage>

      <AddItemDialog
        open={s.addDialogOpen}
        itemToEdit={s.editingItem}
        onItemReloaded={s.setEditingItem}
        existingItems={s.items}
        startFromExisting={s.addFromExisting}
        onDirtyChange={s.dirtyFor.dialog}
        onExited={() => {
          if (!s.pendingReasonAction) s.restoreFocusAfterClose();
        }}
        onClose={() => {
          s.setAddDialogOpen(false);
          s.setAddFromExisting(false);
        }}
        onSave={s.handleSaveItem}
      />

      <ChangeReasonDialog
        open={s.pendingReasonAction !== null}
        title={
          s.pendingReasonAction?.kind === "delete"
            ? t("items.page.reasonDialog.deleteTitle", { name: s.pendingReasonAction.item.name })
            : s.pendingReasonAction?.kind === "freeze"
              ? t("items.page.reasonDialog.freezeTitle", { name: s.pendingReasonAction.item.name })
              : s.pendingReasonAction?.kind === "unfreeze"
                ? t("items.page.reasonDialog.unfreezeTitle", { name: s.pendingReasonAction.item.name })
                : s.pendingReasonAction
                  ? t("items.page.reasonDialog.editTitle", { name: s.pendingReasonAction.name })
                  : t("items.page.reasonDialog.defaultTitle")
        }
        message={
          s.pendingReasonAction?.kind === "delete"
            ? t("items.page.reasonDialog.deleteMessage")
            : s.pendingReasonAction?.kind === "freeze"
              ? t("items.page.reasonDialog.freezeMessage")
              : s.pendingReasonAction?.kind === "unfreeze"
                ? t("items.page.reasonDialog.unfreezeMessage")
                : t("items.page.reasonDialog.editMessage")
        }
        confirmText={
          s.pendingReasonAction?.kind === "delete"
            ? t("items.page.reasonDialog.confirmDelete")
            : s.pendingReasonAction?.kind === "freeze"
              ? t("items.page.reasonDialog.confirmFreeze")
              : s.pendingReasonAction?.kind === "unfreeze"
                ? t("items.page.reasonDialog.confirmUnfreeze")
                : t("items.page.reasonDialog.confirmEdit")
        }
        loading={s.reasonSubmitting}
        error={s.reasonError}
        onDirtyChange={s.dirtyFor.reason}
        onCancel={() => {
          if (!s.reasonSubmitting) {
            const wasEdit = s.pendingReasonAction?.kind === "edit";
            s.setPendingReasonAction(null);
            s.setReasonError(null);
            if (!wasEdit) s.restoreFocusAfterClose();
          }
        }}
        onConfirm={s.handleConfirmReasonAction}
      />
    </>
  );
}
