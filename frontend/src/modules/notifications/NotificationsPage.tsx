import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  FormControl,
  InputLabel,
  Link,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  Typography
} from "@mui/material";
import DoneAllIcon from "@mui/icons-material/DoneAll";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import { FilterBar, LabPage, RegisterTable } from "../../components/lab";
import type { RegisterColumn } from "../../components/lab";
import { MetaBadge, ToneBadge } from "../../components/StatusBadge";
import type { StatusTone } from "../../theme/statusTokens";
import { i18n, useTranslation } from "../../i18n";
import { getErrorMessage } from "../../utils/errorMessage";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { notificationTypeOptions, resolveNotificationTarget } from "./notificationRoutes";
import {
  notificationService,
  type NotificationDto,
  type NotificationStateFilter
} from "./services/notificationService";

const PAGE_SIZE = 25;

function severityTone(severity: string): StatusTone {
  switch (severity.toLowerCase()) {
    case "error":
      return "detected";
    case "warning":
      return "inconclusive";
    default:
      return "info";
  }
}

function severityLabel(severity: string, t: TFunction): string {
  switch (severity.toLowerCase()) {
    case "error":
      return t("severity.error");
    case "warning":
      return t("severity.warning");
    default:
      return t("severity.info");
  }
}

export function NotificationsPage() {
  const navigate = useNavigate();
  const { t } = useTranslation("notifications");

  const stateTabs: readonly { value: NotificationStateFilter; label: string }[] = [
    { value: "all", label: t("tabs.all") },
    { value: "unread", label: t("tabs.unread") },
    { value: "read", label: t("tabs.read") },
    { value: "done", label: t("tabs.done") }
  ];

  const [stateFilter, setStateFilter] = useState<NotificationStateFilter>("all");
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [page, setPage] = useState<number>(0);
  const [reloadSeq, setReloadSeq] = useState<number>(0);

  const [items, setItems] = useState<NotificationDto[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  // The query the rows on screen belong to: they survive a failed or running
  // reload of that query only, never a change of filter or page.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const queryKey = JSON.stringify([stateFilter, typeFilter, searchQuery.trim(), page]);
  const [markingAllRead, setMarkingAllRead] = useState<boolean>(false);
  const [busyRowId, setBusyRowId] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    notificationService
      .list(
        {
          state: stateFilter,
          type: typeFilter || undefined,
          q: searchQuery.trim() || undefined,
          page: page + 1,
          pageSize: PAGE_SIZE
        },
        controller.signal
      )
      .then((result) => {
        if (controller.signal.aborted) return;
        setItems(result.items);
        setTotalCount(result.totalCount);
        setLoadedKey(queryKey);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setError(getErrorMessage(err, i18n.t("errors.load", { ns: "notifications" })));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [stateFilter, typeFilter, searchQuery, page, reloadSeq, queryKey]);

  const handleStateChange = (_: unknown, next: NotificationStateFilter) => {
    setStateFilter(next);
    setPage(0);
  };

  const handleTypeChange = (nextType: string) => {
    setTypeFilter(nextType);
    setPage(0);
  };

  const handleSearch = useCallback((nextQuery: string) => {
    setSearchQuery(nextQuery);
    setPage(0);
  }, []);

  const handleRefresh = useCallback(() => {
    setReloadSeq((s) => s + 1);
  }, []);

  const clearFilters = () => {
    setStateFilter("all");
    setTypeFilter("");
    setSearchQuery("");
    setPage(0);
  };

  const handleMarkAllRead = async () => {
    if (markingAllRead) return;
    setMarkingAllRead(true);
    try {
      await notificationService.markAllRead();
      toast.success(t("toast.allRead"));
      setReloadSeq((s) => s + 1);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, t("errors.markAllRead")), { duration: Infinity });
    } finally {
      setMarkingAllRead(false);
    }
  };

  const handleRowClick = async (row: NotificationDto) => {
    if (busyRowId === row.id) return;
    const target = resolveNotificationTarget(row);
    if (!row.readAt) {
      setBusyRowId(row.id);
      try {
        await notificationService.markRead(row.id);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, t("errors.markRead")), { duration: Infinity });
        setBusyRowId(null);
        return;
      }
      setBusyRowId(null);
      // The read time is the server's: reload rather than stamp it here.
      if (!target) setReloadSeq((s) => s + 1);
    }

    if (target) {
      navigate(target);
    }
  };

  const columns = useMemo<RegisterColumn<NotificationDto>[]>(
    () => [
      {
        key: "severity",
        label: t("severity.label"),
        width: 110,
        render: (row) => (
        <ToneBadge
          tone={severityTone(row.severity)}
          shape={row.severity.toLowerCase() === "error" ? "alarm" : undefined}
          label={severityLabel(row.severity, t)}
        />
      )
      },
      {
        key: "title",
        label: t("columns.title"),
        render: (row) => {
          const isUnread = !row.readAt && !row.resolvedAt;
          const target = resolveNotificationTarget(row);
          const weight = isUnread ? 700 : 500;
          return (
            <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
              {target || !row.readAt ? (
                // No handler of its own: the click reaches the row, which opens the notification.
                // Without a target it only marks read, so it is not dressed as a link.
                <Link
                  component="button"
                  type="button"
                  variant="body2"
                  underline={target ? "always" : "none"}
                  color={target ? "primary" : "inherit"}
                  sx={{ fontWeight: weight, textAlign: "start", minHeight: 24 }}
                >
                  {row.title}
                </Link>
              ) : (
                <Typography variant="body2" sx={{ fontWeight: weight }}>
                  {row.title}
                </Typography>
              )}
              {isUnread && <MetaBadge label={t("badge.unread")} />}
              {row.resolvedAt && <MetaBadge label={t("badge.done")} />}
            </Stack>
          );
        }
      },
      {
        key: "message",
        label: t("columns.message"),
        render: (row) => (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {row.message}
          </Typography>
        )
      },
      {
        key: "sectionName",
        label: t("columns.section"),
        width: 180,
        render: (row) => row.sectionName ?? "—"
      },
      {
        key: "createdAt",
        label: t("columns.created"),
        nowrap: true,
        width: 210,
        render: (row) => (
          <Box component="span" sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {formatDateTimeWithTimeZone(row.createdAt)}
          </Box>
        )
      }
    ],
    [t]
  );

  const hasFilters = stateFilter !== "all" || typeFilter !== "" || searchQuery.trim() !== "";
  const hasCurrentRows = loadedKey === queryKey;

  return (
    <LabPage
      title={t("page.title")}
      subtitle={t("page.subtitle")}
      actions={
        <Button
          variant="outlined"
          startIcon={<DoneAllIcon />}
          onClick={() => void handleMarkAllRead()}
          disabled={loading || markingAllRead}
          sx={{ textTransform: "none", fontWeight: 600 }}
        >
          {markingAllRead ? t("actions.markingAllRead") : t("actions.markAllRead")}
        </Button>
      }
      filters={
        <Stack spacing={1.5}>
          <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
            <Tabs
              variant="scrollable"
              scrollButtons="auto"
              allowScrollButtonsMobile
              value={stateFilter}
              onChange={handleStateChange}
              aria-label={t("tabs.stateLabel")}
            >
              {stateTabs.map((tab) => (
                <Tab key={tab.value} value={tab.value} label={tab.label} sx={{ textTransform: "none", fontWeight: 600 }} />
              ))}
            </Tabs>
          </Box>
          <FilterBar
            search={searchQuery}
            onSearch={handleSearch}
            placeholder={t("filters.searchPlaceholder")}
            resultCount={loading || error ? undefined : totalCount}
            onRefresh={handleRefresh}
            refreshing={loading}
          >
            <FormControl size="small" sx={{ minWidth: { xs: 0, sm: 230 }, width: { xs: "100%", sm: "auto" } }}>
              <InputLabel id="notification-type-filter-label">{t("filters.type")}</InputLabel>
              <Select
                labelId="notification-type-filter-label"
                label={t("filters.type")}
                value={typeFilter}
                onChange={(e) => handleTypeChange(String(e.target.value))}
              >
                <MenuItem value="">{t("filters.allTypes")}</MenuItem>
                {notificationTypeOptions(t).map((opt) => (
                  <MenuItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </FilterBar>
        </Stack>
      }
    >
      {error && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={handleRefresh} sx={{ textTransform: "none", fontWeight: 600 }}>
              {t("actions.retry")}
            </Button>
          }
        >
          {hasCurrentRows ? `${error} ${t("errors.stale")}` : error}
        </Alert>
      )}
      {(!error || hasCurrentRows) && (
        <RegisterTable
          columns={columns}
          rows={items}
          getRowId={(row) => row.id}
          loading={loading && !hasCurrentRows}
          rowSx={(row) =>
            resolveNotificationTarget(row) || !row.readAt
              ? undefined
              : { cursor: "default", "&.MuiTableRow-hover:hover": { backgroundColor: "transparent" } }
          }
          onRowClick={(row) => void handleRowClick(row)}
          serverPaged={{
            totalCount,
            page,
            pageSize: PAGE_SIZE,
            pageSizeOptions: [PAGE_SIZE],
            onPageChange: setPage
          }}
          empty={
            hasFilters
              ? {
                  title: t("empty.filteredTitle"),
                  description: t("empty.filteredDescription"),
                  action: (
                    <Button variant="outlined" onClick={clearFilters} sx={{ textTransform: "none", fontWeight: 600 }}>
                      {t("actions.clearFilters")}
                    </Button>
                  )
                }
              : {
                  title: t("empty.title"),
                  description: t("empty.description")
                }
          }
        />
      )}
    </LabPage>
  );
}
