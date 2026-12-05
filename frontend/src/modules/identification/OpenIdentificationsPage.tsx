import { useCallback, useState } from "react";
import { Alert, Button, Stack } from "@mui/material";
import { isAxiosError } from "axios";
import { LabPage, RegisterTable } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { identificationService, type OpenIdentification } from "../../services/identificationService";
import { useRetentionRead } from "../retention/useRetentionRead";

const pageSize = 25;

export function OpenIdentificationsPage() {
  const { t } = useTranslation("identification");
  const [page, setPage] = useState(1);
  const load = useCallback(
    (signal: AbortSignal) => identificationService.listOpen(page, pageSize, signal),
    [page]
  );
  const { result, retry } = useRetentionRead(load);
  const error = result?.error;
  const rows = result?.data ?? [];
  const columns = [
    { key: "sampleId", label: t("sample"), numeric: true },
    { key: "testOrderId", label: t("testOrder"), numeric: true },
    { key: "source", label: t("source"), render: (row: OpenIdentification) => t(`sources.${row.source}`, { defaultValue: row.source }) },
    { key: "sourceRef", label: t("sourceRef"), numeric: true },
    { key: "requiredCount", label: t("required"), numeric: true },
    { key: "identifiedCount", label: t("identified"), numeric: true }
  ];

  return (
    <LabPage title={t("openTitle")}>
      {error ? (
        <Alert severity="error" action={<Button onClick={retry}>{t("retry")}</Button>}>
          {(isAxiosError<{ message?: string }>(error) && error.response?.data.message) || t("requirementsError")}
        </Alert>
      ) : (
        <RegisterTable
          tableKey="identification.open"
          columns={columns}
          rows={rows}
          loading={!result}
          getRowId={(row) => `${row.testOrderId}:${row.source}:${row.sourceRef}`}
          empty={{ title: t("noneOpen") }}
        />
      )}
      <Stack direction="row" spacing={1}>
        <Button disabled={page === 1 || !result} onClick={() => setPage(page - 1)}>{t("previous")}</Button>
        <Button disabled={rows.length < pageSize} onClick={() => setPage(page + 1)}>{t("next")}</Button>
      </Stack>
    </LabPage>
  );
}
