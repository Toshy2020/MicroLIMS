import { useCallback, useState } from "react";
import { Alert, Button, Skeleton, Stack } from "@mui/material";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useTranslation } from "../../i18n";
import { getErrorMessage } from "../../utils/errorMessage";
import { useRetentionRead } from "../retention/useRetentionRead";
import { TestWorkflowService } from "../testingWorkspace/services/TestWorkflowService";
import { LocationIsolatesButton } from "./LocationIsolatesButton";

export function OrderLocationIsolates({ testOrderId }: { testOrderId: number }) {
  const { t } = useTranslation("identification");
  const [open, setOpen] = useState(false);
  const load = useCallback((signal: AbortSignal) => open
    ? TestWorkflowService.getLocations(testOrderId, signal) : Promise.resolve([]), [open, testOrderId]);
  const { result, retry } = useRetentionRead(load);
  const entered = result?.data?.filter((row) => row.enteredAt) ?? [];

  return (
    <>
      <Button onClick={() => setOpen(true)}>{t("locationIsolatesTitle")}</Button>
      {open && (
        <FloatingDialog open title={t("locationIsolatesTitle")} onClose={() => setOpen(false)}>
          <Stack spacing={2}>
            {!result && <Skeleton role="status" aria-label={t("loadingLocations")} />}
            {result?.error ? (
              <Alert severity="error" action={<Button onClick={retry}>{t("retry")}</Button>}>
                {getErrorMessage(result.error, t("isolateReadError"))}
              </Alert>
            ) : entered.map((row) => (
              <Stack key={row.id} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                {row.locationName}
                <LocationIsolatesButton id={row.id} name={row.locationName} entered />
              </Stack>
            ))}
            {result?.data && !entered.length && <Alert severity="info">{t("unenteredLocation")}</Alert>}
          </Stack>
        </FloatingDialog>
      )}
    </>
  );
}
