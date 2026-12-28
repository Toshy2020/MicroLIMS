import { useCallback, useState } from "react";
import { Alert, Box, Button, Link, Typography } from "@mui/material";
import { isAxiosError } from "axios";
import { Link as RouterLink } from "react-router-dom";
import { LabPage, RegisterTable, type RegisterColumn } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { identificationService, type OpenIdentification } from "../../services/identificationService";
import { routeForTarget } from "../myWork/targetRoutes";
import { Freshness } from "./Freshness";
import { loadPage, useKeptRead } from "./useKeptRead";

const pageSize = 25;

export function OpenIdentificationsPage() {
  const { t } = useTranslation("identification");
  const [page, setPage] = useState(1);
  const load = useCallback(
    (signal: AbortSignal) => loadPage((at) => identificationService.listOpen(at, pageSize, signal), page, pageSize),
    [page]
  );
  const read = useKeptRead(load);
  const { data, error, retry } = read;
  const shownPage = data?.page ?? page;
  const sample = (row: OpenIdentification) => row.sampleReference ?? `#${row.sampleId}`;
  const test = (row: OpenIdentification) => row.testName ?? `#${row.testOrderId}`;
  const columns: RegisterColumn<OpenIdentification>[] = [
    { key: "sample", label: t("sample"), render: sample },
    { key: "test", label: t("test"), render: test },
    { key: "where", label: t("where"), render: (row) => (
      <Box>
        <Typography variant="body2">{row.placeName ?? t("placeUnknown")}</Typography>
        <Typography variant="caption" color="text.secondary">
          {t(`sources.${row.source}`, { defaultValue: row.source })}
        </Typography>
      </Box>
    ) },
    // A required count of 0 means the step has no fixed number of organisms.
    { key: "progress", label: t("progress"), render: (row) => row.requiredCount > 0
      ? t("locationProgress", { identified: row.identifiedCount, required: row.requiredCount })
      : t("pathogenProgress", { identified: row.identifiedCount }) },
    { key: "open", label: t("open"), render: (row) => (
      <Link component={RouterLink} aria-label={t("openLink", { test: test(row), sample: sample(row) })}
        // A pathogen row waits at its test step; a reading is past it and is worked from the sample summary.
        to={routeForTarget(row.source === "PathogenStep"
          ? { type: "test-step", sampleId: row.sampleId, testOrderId: row.testOrderId }
          : { type: "Identification", sampleId: row.sampleId }, row.lab ?? undefined) ?? ""}
        sx={{ display: "inline-block", py: 0.5 }}>
        {t("open")}
      </Link>
    ) }
  ];

  return (
    <LabPage title={t("openTitle")}>
      <Freshness read={read} />
      {error && !data ? (
        <Alert severity="error" action={<Button onClick={retry}>{t("retry")}</Button>}>
          {(isAxiosError<{ message?: string }>(error) && error.response?.data.message) || t("requirementsError")}
        </Alert>
      ) : null}
      {(!error || data) && (
        <RegisterTable
          tableKey="identification.open"
          label={t("openTitle")}
          scrollableRegionLabel={t("openTitle")}
          columns={columns}
          rows={data?.items ?? []}
          loading={!data}
          getRowId={(row) => `${row.testOrderId}:${row.source}:${row.sourceRef}`}
          empty={{ title: t("noneOpen") }}
          serverPaged={{ totalCount: data?.totalCount ?? 0, page: shownPage - 1, pageSize, pageSizeOptions: [pageSize],
            onPageChange: (next) => { if (next + 1 === page) retry(); else setPage(next + 1); } }}
        />
      )}
    </LabPage>
  );
}
