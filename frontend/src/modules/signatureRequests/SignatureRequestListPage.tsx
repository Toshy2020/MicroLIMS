import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, FormControl, InputLabel, MenuItem, Select, Stack } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { Link } from "react-router-dom";
import { FilterBar, LabPage, RegisterTable, type RegisterColumn } from "../../components/lab";
import { Ltr } from "../../components/Ltr";
import { StatusBadge } from "../../components/StatusBadge";
import { useTranslation } from "../../i18n";
import {
  signatureRequestService,
  type SignatureRequestDto,
  type SignatureRequestStatus
} from "../../services/signatureRequestService";
import { monospaceFontFamily } from "../../theme/palette";
import { serverMessage } from "../../utils/errorMessage";
import { formatUtcDateTime } from "../../utils/formatDate";

const STATUS_OPTIONS: SignatureRequestStatus[] = ["Waiting", "Signed", "Refused", "Withdrawn", "Outdated"];
type AllowedPageSize = 25 | 50 | 100;
const PAGE_SIZE: AllowedPageSize = 25;

export function SignatureRequestListPage() {
  const { t } = useTranslation(["signatureRequests", "common"]);
  const [status, setStatus] = useState<SignatureRequestStatus | "">("Waiting");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<AllowedPageSize>(PAGE_SIZE);
  const [rows, setRows] = useState<SignatureRequestDto[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    signatureRequestService
      .list({
        status: status || undefined,
        search: search.trim() || undefined,
        page,
        pageSize,
        signal: controller.signal
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        setRows(res.items);
        setTotalCount(res.totalCount);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(serverMessage(err) ?? t("listLoadFailed"));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, search, page, pageSize, reloadKey, t]);

  const columns: RegisterColumn<SignatureRequestDto>[] = useMemo(
    () => [
      {
        key: "id",
        label: t("columns.request"),
        sortValue: (r) => r.id,
        render: (r) => (
          <Button
            component={Link}
            to={`/signature-requests/${r.id}`}
            size="small"
            sx={{ fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums", minWidth: 0, px: 0.5 }}
          >
            <Ltr>{`#${r.id}`}</Ltr>
          </Button>
        )
      },
      {
        key: "kind",
        label: t("columns.change"),
        sortValue: (r) => t(`kinds.${r.kind}`, { defaultValue: r.kind }),
        render: (r) => t(`kinds.${r.kind}`, { defaultValue: r.kind })
      },
      {
        key: "subjectSummary",
        label: t("columns.record"),
        sortValue: (r) => r.subjectSummary,
        render: (r) => (
          <Ltr>
            <span style={{ fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums" }}>
              {r.subjectSummary}
            </span>
          </Ltr>
        )
      },
      {
        key: "status",
        label: t("columns.status"),
        sortValue: (r) => r.status,
        render: (r) => <StatusBadge status={r.status} />
      },
      {
        key: "requestedBy",
        label: t("columns.requestedBy"),
        sortValue: (r) => r.requestedByName ?? "",
        render: (r) => r.requestedByName ?? `#${r.requestedByUserId}`
      },
      {
        key: "requestedAtUtc",
        label: t("columns.requestedAt"),
        sortValue: (r) => r.requestedAtUtc,
        render: (r) => (
          <Ltr>
            <span style={{ fontVariantNumeric: "tabular-nums" }}>{formatUtcDateTime(r.requestedAtUtc)}</span>
          </Ltr>
        )
      },
      {
        key: "waitingFor",
        label: t("columns.waitingFor"),
        sortValue: (r) => r.requiredSigner,
        render: (r) => r.status !== "Waiting" ? "—" : t(`signers.${r.requiredSigner}`, { defaultValue: r.requiredSigner })
      }
    ],
    [t]
  );

  return (
    <LabPage
      title={t("listTitle")}
      subtitle={t("listSubtitle")}
      actions={
        <Button component={Link} to="/my-work" startIcon={<ArrowBackIcon />} variant="text">
          {t("backToMyWork")}
        </Button>
      }
      filters={
        <FilterBar
          search={search}
          onSearch={(val) => {
            setSearch(val);
            setPage(1);
          }}
          placeholder={t("searchPlaceholder")}
          resultCount={totalCount}
          loading={loading}
          onRefresh={reload}
          refreshing={loading}
          resetVisible={Boolean(search || status !== "Waiting")}
          onReset={() => {
            setSearch("");
            setStatus("Waiting");
            setPage(1);
          }}
        >
          <FormControl size="small" sx={{ minWidth: 160 }}>
            <InputLabel id="sig-req-status-label">{t("statusFilter")}</InputLabel>
            <Select
              labelId="sig-req-status-label"
              label={t("statusFilter")}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as SignatureRequestStatus | "");
                setPage(1);
              }}
            >
              <MenuItem value="">{t("allStatuses")}</MenuItem>
              {STATUS_OPTIONS.map((opt) => (
                <MenuItem key={opt} value={opt}>
                  {t(`common:statuses.${opt}`, { defaultValue: opt })}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </FilterBar>
      }
    >
      <Stack spacing={2}>
        {error && (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={reload}>
                {t("retry")}
              </Button>
            }
          >
            {error}
          </Alert>
        )}
        <RegisterTable
          tableKey="signatureRequests.list"
          columns={columns}
          rows={rows}
          getRowId={(r) => r.id}
          loading={loading}
          pageSize={pageSize}
          serverPaged={{
            // The table counts pages from 0, the server from 1.
            page: page - 1,
            pageSize,
            totalCount,
            onPageChange: (next) => setPage(next + 1),
            onPageSizeChange: (next) => {
              const clamped: AllowedPageSize = next === 50 || next === 100 ? next : 25;
              setPageSize(clamped);
              setPage(1);
            }
          }}
          empty={{
            title: t("emptyTitle"),
            description: t("emptyDescription")
          }}
        />
      </Stack>
    </LabPage>
  );
}
