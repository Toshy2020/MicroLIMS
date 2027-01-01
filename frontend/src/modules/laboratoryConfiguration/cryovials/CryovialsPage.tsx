import { useCallback, useMemo, useState } from "react";
import { Alert, Box, Button, Tab, Tabs, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useTranslation } from "../../../i18n";
import { usePersistedTab } from "../../../hooks/usePersistedTab";
import { LabPage } from "../../../components/lab";
import { useTableState } from "../../../components/lab/table/useTableState";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { DraftGuard } from "../../../components/DraftGuard";
import { PrintLabelsDialog } from "../../../components/labels/PrintLabelsDialog";
import { usePostCreateLabelPrint } from "../../../components/labels/usePostCreateLabelPrint";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { ApprovedCryovialListPage } from "../../inventory/approvedLists/ApprovedCryovialListPage";
import { MediaStatusTabs, type StatusTabOption } from "../media/components/MediaStatusTabs";
import { RegisterFilterBar } from "../shared/RegisterFilterBar";
import { useCryovialList } from "./useCryovialList";
import { useCryovialWindows } from "./useCryovialWindows";
import { CRYOVIAL_STATUSES, cryovialStatus, isExpiringSoon, organismName, type CryovialStatus } from "./cryovialStatus";
import type { CryovialItem } from "./types/cryovialTypes";
import { CryovialReviewTable } from "./components/CryovialReviewTable";
import { CryovialWindows } from "./components/CryovialWindows";
import { PrepareCryovialBatchDialog } from "./components/PrepareCryovialBatchDialog";

const TABLE_KEY = "labConfig.cryovials";
const TABLE_OPTIONS = { ignoreParams: ["tab"] };
// While "Approved stock" is open its own table owns the address: no default view of Batches is written there.
const HELD_TABLE_OPTIONS = { ...TABLE_OPTIONS, holdDefaultView: true };
const PAGE_TABS = ["register", "approved"] as const;
type PageTab = (typeof PAGE_TABS)[number];
type StatusTabKey = "" | CryovialStatus;

const textFilter = (filters: Record<string, string | string[]>, name: string) => {
  const value = filters[name];
  return typeof value === "string" ? value : "";
};

function matches(c: CryovialItem, search: string) {
  const q = search.toLowerCase().trim();
  return !q || [c.code, organismName(c), c.material?.materialName, c.material?.batchNumber, c.manufacturerName]
    .some((value) => value?.toLowerCase().includes(q));
}

export function CryovialsPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [tab, setTab] = usePersistedTab("cryovials", PAGE_TABS, "tab");
  const { permissions, userId } = useAuth();
  // One list for both tabs, so that what was done in one is shown, with its version, in the other.
  const list = useCryovialList();
  const { rows, serverNow, timeFailed, loading, error, reload } = list;
  const windows = useCryovialWindows(reload);
  const [message, setMessage] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [windowDirty, setWindowDirty] = useState(false);
  const [prepareDirty, setPrepareDirty] = useState(false);
  const postCreatePrint = usePostCreateLabelPrint();

  // Search, status tab, lists, sort and page live in the address and in saved views.
  const tableState = useTableState(TABLE_KEY, undefined, tab === "register" ? TABLE_OPTIONS : HELD_TABLE_OPTIONS);
  const { setFilter, setSearch, applyState } = tableState;
  const search = tableState.state.search;
  const status = textFilter(tableState.state.filters, "status") as StatusTabKey;
  const organism = textFilter(tableState.state.filters, "organism");
  const expiry = textFilter(tableState.state.filters, "expiryRange");

  const reset = () =>
    applyState(
      { filters: {}, search: "", sort: tableState.state.sort, pageSize: tableState.state.pageSize },
      tableState.viewId
    );

  // Status first, then code, then organism name.
  const sorted = useMemo(
    () =>
      [...(rows ?? [])].sort(
        (a, b) =>
          CRYOVIAL_STATUSES.indexOf(cryovialStatus(a)) - CRYOVIAL_STATUSES.indexOf(cryovialStatus(b)) ||
          a.code.localeCompare(b.code) ||
          (organismName(a) ?? "").localeCompare(organismName(b) ?? "")
      ),
    [rows]
  );

  const beforeStatus = useMemo(
    () =>
      sorted.filter((c) => {
        if (!matches(c, search)) return false;
        if (organism && organismName(c) !== organism) return false;
        if (expiry === "expired") return Boolean(c.isExpired);
        if (expiry === "valid") return !c.isExpired;
        // Without the server's time nobody knows what is expiring: nothing is filtered.
        if (expiry === "expiring_30") return serverNow === null || isExpiringSoon(c, serverNow);
        return true;
      }),
    [sorted, search, organism, expiry, serverNow]
  );
  const shown = status ? beforeStatus.filter((c) => cryovialStatus(c) === status) : beforeStatus;

  const count = (key: StatusTabKey) =>
    rows === null ? null : key ? beforeStatus.filter((c) => cryovialStatus(c) === key).length : beforeStatus.length;
  const statusOptions: StatusTabOption<StatusTabKey>[] = [
    { key: "", label: t("cryovials.statuses.all"), count: count("") },
    ...CRYOVIAL_STATUSES.map((key) => ({ key, label: t(`cryovials.statuses.${key}`), count: count(key) }))
  ];

  const organisms = useMemo(
    () => [...new Set(sorted.map(organismName).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b)),
    [sorted]
  );

  const done = useCallback(
    (text: string) => {
      setMessage(text);
      void reload();
    },
    [reload]
  );

  const prepareButton = (
    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setPreparing(true)} fullWidth={isPhone}
      sx={{ whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined } }}>
      {t("cryovials.page.prepareBatch")}
    </Button>
  );

  const header = (
    <Box sx={{ width: "100%" }}>
      <Tabs value={tab} onChange={(_, value: PageTab) => setTab(value)} sx={{ mb: 2, borderBottom: 1, borderColor: "divider" }}>
        <Tab value="register" label={t("cryovials.page.tabBatches")} />
        <Tab value="approved" label={t("cryovials.page.tabStock")} />
      </Tabs>
      {tab === "register" && (
        <MediaStatusTabs
          options={statusOptions}
          value={status}
          onChange={(value) => setFilter("status", value)}
          ariaLabel={t("cryovials.statuses.ariaLabel")}
          selectAriaLabel={t("cryovials.statuses.ariaLabel")}
        />
      )}
    </Box>
  );

  const filtered = Boolean(search || status || organism || expiry);
  const toolbar = (
    <Box sx={{ p: 1.5, borderBottom: 1, borderColor: "divider", bgcolor: "background.paper" }}>
      <RegisterFilterBar
        search={search}
        onSearch={setSearch}
        searchLabel={t("cryovials.filters.searchCodeOrganismBatch")}
        selects={[
          {
            label: t("cryovials.filters.organism"),
            value: organism,
            allLabel: t("register.all"),
            options: organisms.map((name) => ({ value: name, label: name })),
            onChange: (value) => setFilter("organism", value)
          },
          {
            label: t("cryovials.filters.expiry"),
            value: expiry,
            allLabel: t("register.all"),
            options: [
              { value: "expiring_30", label: t("cryovials.filters.expiryOptions.expiring_30"), disabled: serverNow === null },
              { value: "expired", label: t("cryovials.filters.expiryOptions.expired") },
              { value: "valid", label: t("cryovials.filters.expiryOptions.valid") }
            ],
            onChange: (value) => setFilter("expiryRange", value)
          }
        ]}
        resultCount={rows === null ? null : shown.length}
        onRefresh={() => void reload()}
        refreshing={loading}
        onReset={filtered ? reset : undefined}
        table={{ tableKey: TABLE_KEY, tableState }}
      />
    </Box>
  );

  return (
    <LabPage title={t("cryovials.page.title")} titlePrintHidden={tab === "approved"} actions={tab === "register" ? prepareButton : undefined} kpis={header}>
      <DraftGuard dirty={windowDirty || prepareDirty} guardSearch={false} />
      {message && (
        <Alert severity="success" onClose={() => setMessage(null)}>{message}</Alert>
      )}

      {tab === "approved" ? (
        <ApprovedCryovialListPage embedded list={list} onDirtyChange={setWindowDirty} />
      ) : (
        <>
          {error && <LoadErrorAlert message={error} onRetry={() => void reload()} />}
          {!error && timeFailed && (
            <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => void reload()}>{t("common:actions.retry")}</Button>}>
              {t("cryovials.page.serverTimeFailed")}
            </Alert>
          )}
          {!(error && rows === null) && (
            <CryovialReviewTable
              items={shown}
              loading={loading && rows === null}
              isFiltered={filtered}
              tableKey={TABLE_KEY}
              tableState={tableState}
              toolbar={toolbar}
              serverNow={serverNow}
              userId={userId}
              canApprove={permissions.includes(PERMISSIONS.CRYOVIALS_APPROVE)}
              onAction={windows.openWindow}
            />
          )}
        </>
      )}

      <CryovialWindows windows={windows} onDone={done} onDirtyChange={setWindowDirty} />

      <PrepareCryovialBatchDialog
        open={preparing}
        onClose={() => setPreparing(false)}
        onDirtyChange={setPrepareDirty}
        onSuccess={(_text, created) => {
          setPreparing(false);
          done(t("cryovials.page.prepared"));
          if (created) {
            postCreatePrint.offerPrint([
              { entityType: "Cryovial", entityId: created.id, code: created.code, displayName: created.organismName || created.code }
            ]);
          }
        }}
      />

      <PrintLabelsDialog open={postCreatePrint.dialogOpen} targets={postCreatePrint.targets} onClose={postCreatePrint.closeDialog} />
    </LabPage>
  );
}
