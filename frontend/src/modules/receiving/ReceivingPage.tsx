import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Box, Button, Snackbar, Alert, Tab, Tabs } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import RefreshIcon from "@mui/icons-material/Refresh";
import { Trans } from "react-i18next";

import { PageHeader } from "../../components/PageHeader";
import { WorkspaceSkeleton } from "../../components/WorkspaceSkeleton";
import { AuditHistoryDialog } from "../../components/AuditHistoryDialog";
import { Ltr } from "../../components/Ltr";
import { useTranslation } from "../../i18n";

import { SampleRecord } from "./types/receivingTypes";
import { ReceiveService } from "./services/ReceiveService";
import { SampleRegisterTable, SAMPLE_REGISTER_DEFAULTS } from "./components/SampleRegisterTable";
import { ExpectedSampleRegistration } from "./dialogs/ExpectedSampleRegistration";
import { ReceivedBanner } from "./newSamples/ReceivedBanner";
import { labelTargets, useReceivedSamples, type Received } from "./newSamples/received";
import { ExpectedSamples } from "../erp/ExpectedSamples";
import type { ExpectedSample } from "../../services/erpService";
import { EditSampleDetailsDialog } from "./dialogs/EditSampleDetailsDialog";
import { VoidSampleConfirmationDialog } from "./dialogs/VoidSampleConfirmationDialog";
import { ChangeCustomerDialog } from "./dialogs/ChangeCustomerDialog";
import { AddLaboratoryDialog } from "./dialogs/AddLaboratoryDialog";
import { SelectRetestTestsDialog } from "./dialogs/SelectRetestTestsDialog";
import { SampleSummaryDialog } from "../testingWorkspace/SampleSummaryDialog";
import { PrintLabelsDialog } from "../../components/labels/PrintLabelsDialog";
import { usePostCreateLabelPrint } from "../../components/labels/usePostCreateLabelPrint";
import { useAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { useRowSelection } from "../../components/lab/table/useRowSelection";
import { useTableState } from "../../components/lab/table/useTableState";
import { fetchAllPages } from "../../services/fetchAllPages";
import { laboratorySectionService, type LaboratorySection } from "../../services/laboratorySectionService";
import { matchesSampleSearch } from "./utils/sampleSearch";

// The main Receiving area only offers these three item-based categories
// (design.md §3.1) - Water/EM/After Cleaning are received from inside
// their owning lab's workspace instead.
const RECEIVING_CATEGORY_NAMES = ["FinishedProduct", "RawMaterial", "PackagingMaterial"];

// Receiving desk (Samples.Receive / Samples.ReceiveOwnLab): register of FP/RM/PM samples, a
// "Receive" wizard with a required target-lab choice, and a signed
// "Add Laboratory" action for samples already on the register (requires Samples.Receive).
export function ReceivingPage() {
  const { t } = useTranslation(["receiving", "admin"]);
  const { permissions, role } = useAuth();
  const canReceive = permissions.includes(PERMISSIONS.SAMPLES_RECEIVE);
  const canReceiveOwnLab = permissions.includes(PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB);
  const canReceiveAny = canReceive || canReceiveOwnLab;
  const canCorrect = permissions.includes(PERMISSIONS.SAMPLES_CORRECT);
  // Rows are selectable here only to export them; with no export permission the register offers no checkboxes.
  const canExport = permissions.includes(PERMISSIONS.DATA_EXPORT);
  const tableState = useTableState("samples.receiving", SAMPLE_REGISTER_DEFAULTS);
  const selectionResetKey = useMemo(() => {
    const sortedFilters = Object.keys(tableState.state.filters)
      .sort()
      .map((k) => [k, tableState.state.filters[k]]);
    return JSON.stringify({
      filters: sortedFilters,
      search: tableState.state.search
    });
  }, [tableState.state.filters, tableState.state.search]);
  const selection = useRowSelection<number>(selectionResetKey);

  const [samples, setSamples] = useState<SampleRecord[] | null>(null);
  const [sections, setSections] = useState<LaboratorySection[]>([]);
  const [showSearch, setShowSearch] = useState(() => Boolean(tableState.state.search.trim()));
  const searchQuery = tableState.state.search.trim().toLowerCase();
  const [loading, setLoading] = useState(true);
  const [registerFailed, setRegisterFailed] = useState(false);
  const navigate = useNavigate();
  const [tab, setTab] = useState<"register" | "expected">("register");
  const [expected, setExpected] = useState<ExpectedSample>();
  const [expectedRevision, setExpectedRevision] = useState(0);
  const showExpected = canReceiveOwnLab && tab === "expected";
  const [editSample, setEditSample] = useState<SampleRecord | null>(null);
  const [voidingSample, setVoidingSample] = useState<SampleRecord | null>(null);
  const [changingCustomer, setChangingCustomer] = useState<SampleRecord | null>(null);
  const [addingLabSample, setAddingLabSample] = useState<SampleRecord | null>(null);
  const [selectingTestsSample, setSelectingTestsSample] = useState<SampleRecord | null>(null);
  const [summarySampleId, setSummarySampleId] = useState<number | null>(null);
  const [auditSampleId, setAuditSampleId] = useState<number | null>(null);
  const [notification, setNotification] = useState<{ text: ReactNode; severity: "success" | "error" } | null>(null);
  const postCreatePrint = usePostCreateLabelPrint();
  const { offerPrint } = postCreatePrint;
  const offerReceived = useCallback((received: Received) => offerPrint(labelTargets(received)), [offerPrint]);
  const arrived = useReceivedSamples(offerReceived);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setRegisterFailed(false);
    try {
      // Every page of every category (the workspace list API filters to a
      // single category at a time and caps a page at 100) merged into one register.
      const pages = await Promise.all(
        RECEIVING_CATEGORY_NAMES.map((category) =>
          fetchAllPages((page, pageSize) => ReceiveService.getRecordsPaged({ category, page, pageSize })))
      );
      const merged = pages.flat();
      merged.sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
      setSamples(merged);
    } catch {
      setRegisterFailed(true);
      setNotification({ text: t("toast.loadFailed"), severity: "error" });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  useEffect(() => {
    if (tableState.state.search.trim()) {
      setShowSearch(true);
    }
  }, [tableState.state.search]);

  useEffect(() => {
    if (!showSearch) return;
    const controller = new AbortController();
    laboratorySectionService
      .getSections(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setSections(list);
      })
      .catch(() => {
        // Section names are supplementary for search; sample fields still match.
      });
    return () => controller.abort();
  }, [showSearch]);

  const sectionNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const sec of sections) map.set(sec.sectionId, sec.sectionName);
    return map;
  }, [sections]);

  const displayedSamples = useMemo(() => {
    if (!samples || !searchQuery) return samples;
    return samples.filter((sample) => {
      const labIds = new Set<number>();
      for (const test of sample.assignedTests ?? []) {
        if (typeof test.sectionId === "number") labIds.add(test.sectionId);
      }
      if (typeof sample.labSectionId === "number") labIds.add(sample.labSectionId);
      const labNames = Array.from(labIds).map((id) => sectionNameMap.get(id) ?? `Lab #${id}`);
      return matchesSampleSearch(sample, searchQuery, labNames);
    });
  }, [samples, searchQuery, sectionNameMap]);

  return (
    <Box>
      <PageHeader
        title={t("page.title")}
        subtitle={t("page.subtitle")}
      >
        <Box sx={{ display: "flex", gap: 1.5 }}>
          <Button
            variant="outlined"
            onClick={() => { if (showExpected) setExpectedRevision(value => value + 1); else void loadRecords(); }}
            disabled={!showExpected && loading}
            startIcon={<RefreshIcon />}
            sx={{ fontWeight: 600 }}
          >
            {t("actions.refresh")}
          </Button>
          {canReceive && canReceiveOwnLab && !showExpected && (
            <Button
              variant="contained"
              onClick={() => navigate("/receiving/new")}
              startIcon={<AddIcon />}
              sx={{ fontWeight: 700 }}
            >
              {t("actions.receive")}
            </Button>
          )}
        </Box>
      </PageHeader>

      {arrived.received && (
        <ReceivedBanner received={arrived.received} onClose={arrived.clear}
          onPrint={() => arrived.received && offerReceived(arrived.received)} />
      )}

      {canReceiveOwnLab && <Tabs value={tab} onChange={(_, value: "register" | "expected") => setTab(value)}
        aria-label={t("page.title")}>
        <Tab value="register" id="receiving-register-tab" aria-controls="receiving-register-panel" label={t("admin:erp.register")} />
        <Tab value="expected" id="receiving-expected-tab" aria-controls="receiving-expected-panel" label={t("admin:erp.expected")} />
      </Tabs>}
      {showExpected ? <Box role="tabpanel" id="receiving-expected-panel" aria-labelledby="receiving-expected-tab">
        <ExpectedSamples revision={expectedRevision} onReceive={setExpected} />
      </Box> : <Box role={canReceiveOwnLab ? "tabpanel" : undefined} id="receiving-register-panel"
        aria-labelledby={canReceiveOwnLab ? "receiving-register-tab" : undefined}>
        {registerFailed && <Alert severity="error">{t("toast.loadFailed")}</Alert>}
        {displayedSamples === null && !registerFailed ? <WorkspaceSkeleton tiles={0} rows={6} /> : displayedSamples && (
          <SampleRegisterTable
            samples={displayedSamples}
        tableKey="samples.receiving"
        tableState={tableState}
        showSearch={showSearch}
        selection={canExport ? selection : undefined}
        legacyColumnsKey="microlims.receivingRegister.columns"
        onTestClick={(_test, sample) => setSummarySampleId(sample.sampleId)}
        onViewSummary={(sample) => setSummarySampleId(sample.sampleId)}
        onEdit={canCorrect ? ((sample) => setEditSample(sample)) : undefined}
        onViewReport={(sample) => window.open(`/samples/${sample.sampleId}/report`, "_blank")}
        onViewAuditHistory={(sample) => setAuditSampleId(sample.sampleId)}
        onPrepareSample={(sample) => setSummarySampleId(sample.sampleId)}
        onVoid={canCorrect ? ((sample) => setVoidingSample(sample)) : undefined}
        onChangeCustomer={canCorrect ? setChangingCustomer : undefined}
        onAddLaboratory={canReceive ? ((sample) => setAddingLabSample(sample)) : undefined}
            onSelectTests={(sample) => setSelectingTestsSample(sample)}
          />
        )}
      </Box>}

      {canReceiveAny && expected && (
        <ExpectedSampleRegistration
          key={expected.id}
          expected={expected}
          onClose={() => setExpected(undefined)}
          onSuccess={(created) => {
            setExpectedRevision((value) => value + 1);
            void loadRecords();
            offerPrint(created.map((sample) => ({ entityType: "Sample", entityId: sample.id, code: sample.referenceNumber, displayName: "Sample" })));
            setNotification({
              text: <Trans i18nKey="toast.received" ns="receiving" count={created.length} values={{ count: created.length }} components={{ ltr: <Ltr>{null}</Ltr> }} />,
              severity: "success"
            });
          }}
        />
      )}

      {canCorrect && (
        <EditSampleDetailsDialog
          open={Boolean(editSample)}
          sample={editSample}
          onClose={() => setEditSample(null)}
          onSuccess={() => {
            setEditSample(null);
            setNotification({ text: t("toast.corrected"), severity: "success" });
            loadRecords();
          }}
        />
      )}

      {canCorrect && (
        <VoidSampleConfirmationDialog
          open={Boolean(voidingSample)}
          sample={voidingSample}
          onClose={() => setVoidingSample(null)}
          onWaiting={() => { void loadRecords(); }}
          onSuccess={() => {
            setVoidingSample(null);
            setNotification({ text: t("toast.voided"), severity: "success" });
            loadRecords();
          }}
        />
      )}

      {canCorrect && changingCustomer && <ChangeCustomerDialog sample={changingCustomer}
        onWaiting={() => { void loadRecords(); }}
        onClose={() => setChangingCustomer(null)} onSaved={() => { setChangingCustomer(null); void loadRecords(); }} />}

      {canReceive && (
        <AddLaboratoryDialog
          open={Boolean(addingLabSample)}
          sample={addingLabSample}
          onClose={() => setAddingLabSample(null)}
          onWaiting={() => { void loadRecords(); }}
          onSuccess={() => {
            setAddingLabSample(null);
            setNotification({ text: t("toast.labAdded"), severity: "success" });
            loadRecords();
          }}
        />
      )}

      <SelectRetestTestsDialog
        open={Boolean(selectingTestsSample)}
        sample={selectingTestsSample}
        canSelect={canCorrect && (role === "SectionHead" || role === "Reviewer")}
        onClose={() => setSelectingTestsSample(null)}
        onSuccess={() => {
          setSelectingTestsSample(null);
          setNotification({ text: t("toast.testsSelected"), severity: "success" });
          loadRecords();
        }}
      />

      <SampleSummaryDialog
        open={Boolean(summarySampleId)}
        sampleId={summarySampleId}
        onClose={() => {
          setSummarySampleId(null);
          loadRecords();
        }}
      />

      <AuditHistoryDialog
        open={Boolean(auditSampleId)}
        entityName="Sample"
        entityId={auditSampleId}
        recordName={samples?.find((s) => s.sampleId === auditSampleId)?.referenceNumber}
        onClose={() => setAuditSampleId(null)}
      />

      <PrintLabelsDialog
        open={postCreatePrint.dialogOpen}
        targets={postCreatePrint.targets}
        onClose={postCreatePrint.closeDialog}
      />

      <Snackbar
        open={Boolean(notification)}
        autoHideDuration={5000}
        onClose={() => setNotification(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        {notification ? (
          <Alert severity={notification.severity} onClose={() => setNotification(null)} sx={{ borderRadius: 1.5 }}>
            {notification.text}
          </Alert>
        ) : undefined}
      </Snackbar>
    </Box>
  );
}
