import { useCallback, useState } from "react";
import { Box, Button, Checkbox, Link, Stack, Tab, Tabs, Typography } from "@mui/material";
import { Link as RouterLink, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { laboratorySectionService } from "../../services/laboratorySectionService";
import { retentionService } from "../../services/retentionService";
import type { DisposalRequestSummaryDto, RetainedSampleSummaryDto } from "../../services/retentionService";
import { useStabilityRead } from "../stability/useStabilityRead";
import { allowedPageSize, positiveInt } from "./pageAddress";
import { UnknownRecord } from "./UnknownRecord";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { Choice, Ellipsis, idStyle, numericStyle, ReadState, RetentionForm, RetentionStatus } from "./RetentionFields";

const requestPath = (id: number) => `/retention/disposal/${id}`;

export function DisposalPage() {
  const oldId = useSearchParams()[0].get("requestId");
  // Old links named the request in the query.
  if (oldId === null) return <DisposalLists />;
  const id = positiveInt(oldId);
  return id === undefined ? <UnknownRecord kind="request" /> : <Navigate to={requestPath(id)} replace />;
}

function DisposalLists() {
  const { t } = useTranslation("retention");
  const { permissions } = useAuth();
  const canManage = permissions.includes(PERMISSIONS.RETENTION_MANAGE);
  const canApprove = permissions.includes(PERMISSIONS.RETENTION_APPROVE_DISPOSAL);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const chosenTab = searchParams.get("tab");
  const tab = chosenTab === "due" || chosenTab === "requests" ? chosenTab : canApprove && !canManage ? "requests" : "due";
  const page = positiveInt(searchParams.get("p")) ?? 1;
  const pageSize = allowedPageSize(searchParams.get("ps"));
  const location = useLocation();
  // The request page's way back returns to this tab and page.
  const from = { from: location.pathname + location.search };
  const change = (values: Record<string, string | undefined>) =>
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(values)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true }
    );

  // Kept here, above both tabs, so that a tab switch does not lose the selection.
  const [selectedDueIds, setSelectedDueIds] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);
  const [createSectionId, setCreateSectionId] = useState("");
  const [openingSectionId, setOpeningSectionId] = useState("");

  const loadDue = useCallback((signal: AbortSignal) => retentionService.dueForDisposal(signal), []);
  const loadRequests = useCallback(
    (signal: AbortSignal) => retentionService.listDisposalRequests({ page, pageSize }, signal),
    [page, pageSize]
  );
  const loadSections = useCallback((signal: AbortSignal) => laboratorySectionService.getSections(signal), []);

  const dueRead = useStabilityRead(loadDue);
  const requestsRead = useStabilityRead(loadRequests);
  const sectionsRead = useStabilityRead(loadSections);
  const dueRows = dueRead.data ?? [];
  const sectionNames = new Map((sectionsRead.data ?? []).map((s) => [s.sectionId, s.sectionName]));

  function toggleDueSelection(id: number, checked: boolean) {
    setSelectedDueIds((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  }

  return (
    <LabPage title={t("disposal.title")} subtitle={t("disposal.subtitle")}>
      {/* A failed list on the tab that is not open must still be said. */}
      <PartialOutageBanner
        sources={[
          ...(dueRead.error && requestsRead.data ? [t("disposal.dueTitle")] : []),
          ...(requestsRead.error && dueRead.data ? [t("disposal.requestsTitle")] : []),
          ...(sectionsRead.error ? [t("fields.section")] : [])
        ]}
        onRetry={() => {
          if (dueRead.error) dueRead.retry();
          if (requestsRead.error) requestsRead.retry();
          if (sectionsRead.error) sectionsRead.retry();
        }}
      />

      <Tabs value={tab} onChange={(_event, next: string) => change({ tab: next })} aria-label={t("disposal.title")}>
        <Tab value="due" id="disposal-tab-due" aria-controls="disposal-panel" label={t("disposal.dueTitle")} />
        <Tab value="requests" id="disposal-tab-requests" aria-controls="disposal-panel" label={t("disposal.requestsTab")} />
      </Tabs>

      <Box role="tabpanel" id="disposal-panel" aria-labelledby={`disposal-tab-${tab}`}>
        {tab === "due" ? (
          <Stack spacing={1}>
            {canManage && (
              <Button
                variant="contained"
                sx={{ alignSelf: "flex-end" }}
                onClick={() => {
                  const first = dueRows.find((r) => selectedDueIds.includes(r.id));
                  const sectionId = first ? String(first.sectionId) : "";
                  setCreateSectionId(sectionId);
                  setOpeningSectionId(sectionId);
                  setCreating(true);
                }}
              >
                {t("disposal.newRequest")}
              </Button>
            )}
            {dueRead.error !== undefined ? (
              <ReadState error={dueRead.error} retry={dueRead.retry} />
            ) : (
          <RegisterTable<RetainedSampleSummaryDto>
            label={t("disposal.dueTitle")}
            tableKey="retention.due"
            rows={dueRows}
            loading={!dueRead.data}
            getRowId={(row) => row.id}
            empty={{ title: t("disposal.dueEmpty") }}
            columns={[
              ...(canManage
                ? [
                    {
                      key: "select",
                      label: t("disposal.selectColumn"),
                      render: (row: RetainedSampleSummaryDto) => (
                        <Checkbox
                          size="small"
                          checked={selectedDueIds.includes(row.id)}
                          onChange={(e) => toggleDueSelection(row.id, e.target.checked)}
                          slotProps={{
                            input: {
                              "aria-label": t("disposal.selectSampleAria", { number: row.number })
                            }
                          }}
                        />
                      )
                    }
                  ]
                : []),
              {
                key: "number",
                nowrap: true,
                label: t("register.number"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                    {row.number}
                  </Box>
                )
              },
              {
                key: "sampleReferenceNumber",
                nowrap: true,
                label: t("register.sampleRef"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                    {row.sampleReferenceNumber}
                  </Box>
                )
              },
              {
                key: "itemName",
                label: t("register.item"),
                sortable: true,
                render: (row) => (row.itemName ? <Ellipsis value={row.itemName} maxWidth={200} /> : "—")
              },
              {
                key: "batchNumber",
                nowrap: true,
                label: t("register.batch"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={{ ...idStyle, whiteSpace: "nowrap" }}>
                    {row.batchNumber ?? "—"}
                  </Box>
                )
              },
              {
                key: "retentionEndDate",
                nowrap: true,
                label: t("register.retentionEndDate"),
                sortable: true,
                render: (row) => (
                  <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>
                    {row.retentionEndDate ? formatLabCalendarDate(row.retentionEndDate) : t("common:retentionPeriodNotSet")}
                  </Box>
                )
              },
              {
                key: "status",
                label: t("fields.status"),
                sortable: true,
                render: (row) => <RetentionStatus value={row.status} />
              }
            ]}
          />
            )}
          </Stack>
        ) : requestsRead.error !== undefined ? (
          <ReadState error={requestsRead.error} retry={requestsRead.retry} />
        ) : (
          <RegisterTable<DisposalRequestSummaryDto>
            label={t("disposal.requestsTitle")}
            tableKey="retention.disposalRequests"
            rows={requestsRead.data?.items ?? []}
            loading={!requestsRead.data}
            getRowId={(row) => row.id}
            empty={{ title: t("disposal.requestsEmpty") }}
            columns={[
              {
                key: "number",
                label: t("disposal.requestNumber"),
                render: (row) => (
                  <Link component={RouterLink} to={requestPath(row.id)} state={from} sx={{ ...idStyle, display: "inline-block", py: 0.5, whiteSpace: "nowrap" }}>
                    {row.number}
                  </Link>
                )
              },
              {
                key: "sectionId",
                label: t("fields.section"),
                render: (row) => sectionNames.get(row.sectionId) ?? `#${row.sectionId}`
              },
              {
                key: "status",
                label: t("fields.status"),
                render: (row) => <RetentionStatus value={row.status} />
              }
            ]}
            rowActions={(row) => [
              {
                label: t("disposal.openRequest"),
                onClick: () => void navigate(requestPath(row.id), { state: from })
              }
            ]}
            serverPaged={{
              page: (requestsRead.data?.page ?? page) - 1,
              pageSize,
              totalCount: requestsRead.data?.totalCount ?? 0,
              onPageChange: (next) => change({ p: next > 0 ? String(next + 1) : undefined }),
              onPageSizeChange: (size) => change({ ps: size === 25 ? undefined : String(size), p: undefined })
            }}
          />
        )}
      </Box>

      {creating && (
        <RetentionForm
          title={t("disposal.newRequest")}
          submitLabel={t("disposal.createRequest")}
          close={() => setCreating(false)}
          dirty={createSectionId !== openingSectionId}
          disabled={!createSectionId}
          submit={async () => {
            const created = await retentionService.createDisposalRequest({
              sectionId: Number(createSectionId),
              retainedSampleIds: selectedDueIds.length > 0 ? selectedDueIds : null
            });
            void navigate(requestPath(created.summary.id));
          }}
        >
          <Typography variant="body2">
            {selectedDueIds.length > 0
              ? t("disposal.selectedCount", { count: selectedDueIds.length })
              : t("disposal.noneSelected")}
          </Typography>
          {selectedDueIds.length > 0 && (
            <Typography variant="body2" sx={{ ...idStyle, overflowWrap: "anywhere" }}>
              {dueRows
                .filter((r) => selectedDueIds.includes(r.id))
                .map((r) => r.number)
                .join(", ")}
            </Typography>
          )}
          <Choice
            label={t("fields.section")}
            value={createSectionId}
            onChange={setCreateSectionId}
            items={(sectionsRead.data ?? []).map((s) => ({ value: String(s.sectionId), label: s.sectionName }))}
          />
        </RetentionForm>
      )}
    </LabPage>
  );
}
