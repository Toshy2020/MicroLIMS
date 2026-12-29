import { Alert, Button, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { ChangeReasonDialog } from "../../../components/config/ChangeReasonDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { LabScopeNotice } from "../../../components/LabScopeNotice";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../../components/lab";
import { useTranslation } from "../../../i18n";
import type { PageArea } from "./testMasterArea";
import type { TestMasterLab } from "./testMaster/testMasterConstants";
import { TestMasterTabs } from "./testMaster/TestMasterTabs";
import { buildTestMasterColumns, TestMasterPhoneCard } from "./testMasterRegisterColumns";
import { TestMasterLabSelect, TestMasterToolbar } from "./TestMasterToolbar";
import {
  TEST_MASTER_TABLE_KEY,
  useTestMasterRegisterState
} from "./useTestMasterRegisterState";
import { TestMasterWizard } from "./testWizard/TestMasterWizard";

export function TestMasterPage({ lab: initialLabProp, area: initialAreaProp }: { lab?: TestMasterLab; area?: PageArea }) {
  const { t: tr } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const s = useTestMasterRegisterState(initialLabProp, initialAreaProp);

  if (s.labUnavailable && s.requestedLabCode) {
    return (
      <LabPage title={tr("testMastersRegister.title")}>
        <LabScopeNotice
          kind="unavailable"
          requestedCode={s.requestedLabCode}
          options={s.scopeOptions}
          onSelect={(code) => s.updateUrlParam("lab", code)}
        />
      </LabPage>
    );
  }

  const columns = buildTestMasterColumns(tr, s.isFp, s.currentListUrl);
  const isLoadingFirst = !s.definitionsLoaded && !s.definitionsError && s.definitionsLoading;
  const isSectionsLoading = s.sectionsState === "loading";
  const showLoadError = (s.definitionsError && !s.definitionsLoaded) || s.sectionsState === "failed";
  const tableLoading = isSectionsLoading || (s.definitionsLoading && !s.definitionsLoaded);
  const filtersActive =
    s.labOptions.length > 0 && (Boolean(s.searchQuery.trim()) || s.statusTab !== "all" || s.typeFilter !== "All");

  return (
    <>
      <LabPage
        title={tr("testMastersRegister.title")}
        titleAside={
          s.scopeOptions.length > 1 ? (
            <TestMasterLabSelect
              scopeOptions={s.scopeOptions}
              selectedLabCode={s.selectedLabCode}
              onSelect={(code) => s.updateUrlParam("lab", code)}
              tr={tr}
            />
          ) : undefined
        }
        actions={
          s.canManage ? (
            <Button
              ref={s.addButtonRef}
              variant="contained"
              startIcon={<AddIcon />}
              onClick={s.openCreateDialog}
              fullWidth={isPhone}
              sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined } }}
            >
              {tr("testMastersRegister.addTest")}
            </Button>
          ) : null
        }
        kpis={
          <TestMasterTabs
            showAreas={s.isFp}
            area={s.area}
            onAreaChange={(next) => s.updateUrlParam("area", next)}
            statusTab={s.statusTab}
            counts={s.counts}
            isPhone={isPhone}
            loading={tableLoading}
            hideTabs={showLoadError}
            tabsRef={s.statusTabsRef}
            onStatusChange={(next) => s.updateUrlParam("status", next)}
          />
        }
      >
        <DraftGuard dirty={s.anyDirty} guardSearch={false} />
        {s.message && <Alert severity={s.message.ok ? "success" : "error"}>{s.message.text}</Alert>}
        {s.outageSources.length > 0 && (
          <PartialOutageBanner sources={s.outageSources} onRetry={s.handleRefresh} />
        )}
        {s.sectionsState === "failed" && (
          <LoadErrorAlert message={tr("testMasterPage.sectionsLoadError")} onRetry={s.handleRefresh} />
        )}
        {s.definitionsError && (
          <LoadErrorAlert message={tr("testMastersRegister.definitionsLoadError")} onRetry={s.handleRefresh} />
        )}

        {!showLoadError && (
          <RegisterTable
            tableKey={TEST_MASTER_TABLE_KEY}
            tableState={s.tableState}
            toolbar={
              <TestMasterToolbar
                tableState={s.tableState}
                searchQuery={s.searchQuery}
                typeFilter={s.typeFilter}
                workflowTypes={s.workflowTypes}
                resultCount={s.visibleOptions.length}
                loading={s.definitionsLoading || isSectionsLoading}
                isPhone={isPhone}
                onRefresh={s.handleRefresh}
                tr={tr}
              />
            }
            columns={columns}
            rows={s.visibleOptions}
            getRowId={(t) => t.id}
            rowActionsLabel={(t) => t.code}
            loading={isLoadingFirst || isSectionsLoading}
            onRowClick={s.openRecord}
            renderPhoneCard={(t, menuButton) => (
              <TestMasterPhoneCard
                test={t}
                menuButton={menuButton}
                isFp={s.isFp}
                currentListUrl={s.currentListUrl}
                tr={tr}
              />
            )}
            rowActions={(t) => [
              ...(s.canManage
                ? [
                    { label: tr("testMasterPage.rowActions.edit"), onClick: (anchor?: HTMLElement) => s.startEdit(t, anchor) },
                    { label: tr("testMasterPage.rowActions.newFromExisting"), onClick: (anchor?: HTMLElement) => s.startDuplicate(t, anchor) },
                    {
                      label: t.isActive
                        ? tr("testMasterPage.rowActions.freeze")
                        : tr("testMasterPage.rowActions.unfreeze"),
                      onClick: (anchor?: HTMLElement) => s.toggleFreeze(t, anchor),
                      danger: t.isActive
                    }
                  ]
                : []),
              ...(s.canSeeHistory
                ? [{ label: tr("testMastersRegister.rowActions.history"), onClick: (anchor?: HTMLElement) => { s.captureRowMenuButton(t.id, anchor); s.setHistoryFor(t); } }]
                : [])
            ]}
            empty={
              filtersActive
                ? {
                    title: tr("testMasterPage.emptyTitle"),
                    description: tr("testMasterPage.emptySearchDesc")
                  }
                : {
                    title: tr("testMasterPage.emptyTitle"),
                    description: tr("testMasterPage.emptyDesc"),
                    action: s.canManage ? (
                      <Button variant="contained" startIcon={<AddIcon />} onClick={s.openCreateDialog} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                        {tr("testMastersRegister.addTest")}
                      </Button>
                    ) : undefined
                  }
            }
          />
        )}

        {s.isFp && !showLoadError && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
            {tr("testMastersRegister.bothAreasNote")}
          </Typography>
        )}
      </LabPage>

      <TestMasterWizard
        open={s.wizardMode !== null}
        lab={s.activeLab}
        area={s.isFp ? s.area : undefined}
        editingTest={s.wizardMode?.kind === "edit" ? s.wizardMode.test : null}
        duplicateFrom={s.wizardMode?.kind === "duplicate" ? s.wizardMode.test : null}
        defaultSectionId={s.myLabSections.length === 1 ? s.myLabSections[0].sectionId : ""}
        sections={s.allSections.filter((sec) => s.sectionsState === "loaded" && s.inLab(sec.sectionId))}
        mySections={s.myLabSections}
        hplcMethods={s.hplcMethods}
        onCreateWithSteps={s.addWithSteps}
        onUpdateTest={(id, payload, reason, version, changeControl) =>
          s.update(id, payload, undefined, undefined, reason, version, changeControl)
        }
        onReloadDefinitions={s.reload}
        onDirtyChange={s.dirtyFor.wizard}
        onExited={s.restoreFocusAfterClose}
        onClose={() => s.setWizardMode(null)}
        onSaved={(saved, savedModel, mode) => {
          const savedCode = savedModel.code.trim();
          if (mode === "edit") {
            s.setMessage({ text: tr("testMasterPage.updatedMsg", { code: savedCode }), ok: true });
          } else {
            s.setMessage({ text: tr("testMasterPage.addedMsg", { code: savedCode }), ok: true });
            if (s.wizardMode?.kind === "duplicate" && saved?.id != null) {
              s.setOpenCreatedId(saved.id);
            } else if (!s.isFp && saved?.id != null && savedModel.steps.length === 0) {
              s.setOpenCreatedId(saved.id);
            }
          }
        }}
      />

      <ChangeReasonDialog
        open={s.pendingReasonAction !== null}
        title={
          s.pendingReasonAction
            ? s.pendingReasonAction.test.isActive
              ? tr("testMasterPage.freezeDialogTitle", { code: s.pendingReasonAction.test.code })
              : tr("testMasterPage.unfreezeDialogTitle", { code: s.pendingReasonAction.test.code })
            : tr("testMasterPage.reasonFallbackTitle")
        }
        message={
          s.pendingReasonAction?.test.isActive
            ? tr("testMasterPage.freezeDialogMessage")
            : tr("testMasterPage.unfreezeDialogMessage")
        }
        confirmText={
          s.pendingReasonAction?.test.isActive
            ? tr("testMasterPage.rowActions.freeze")
            : tr("testMasterPage.rowActions.unfreeze")
        }
        loading={s.reasonSaving}
        error={s.reasonDialogError}
        onDirtyChange={s.dirtyFor.reason}
        onConfirm={s.confirmReasonAction}
        onCancel={() => {
          if (!s.reasonSaving) {
            s.setPendingReasonAction(null);
            s.setReasonDialogError(null);
            s.restoreFocusAfterClose();
          }
        }}
      />
      {s.freezeGate.prompt}

      <AuditHistoryDialog
        open={s.historyFor != null}
        onClose={() => {
          s.setHistoryFor(null);
          s.restoreFocusAfterClose();
        }}
        entityName="TestDefinition"
        entityId={s.historyFor?.id ?? null}
        recordName={s.historyFor?.code}
        note={tr("testMasterRecord.historyStepsNote")}
      />
    </>
  );
}
