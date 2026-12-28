import { useCallback, useState } from "react";
import { Checkbox, FormControlLabel, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../i18n";
import { retentionService } from "../../services/retentionService";
import type { DisposalRequestDetailDto } from "../../services/retentionService";
import { useStabilityRead } from "../stability/useStabilityRead";
import { formatLabCalendarDate } from "../../utils/formatDate";
import { ReadState, RetentionForm } from "./RetentionFields";

/** The samples due for the request's laboratory that are not in it yet. */
export function AddSamplesDialog({
  detail,
  close,
  added
}: {
  detail: DisposalRequestDetailDto;
  close: () => void;
  added: () => void;
}) {
  const { t } = useTranslation("retention");
  const [selected, setSelected] = useState<number[]>([]);
  const load = useCallback((signal: AbortSignal) => retentionService.dueForDisposal(signal), []);
  const read = useStabilityRead(load);
  const present = new Set(detail.items.map((item) => item.retainedSampleId));
  const due = read.data?.filter((row) => row.sectionId === detail.summary.sectionId && !present.has(row.id));
  const number = detail.summary.number;

  return (
    <RetentionForm
      title={t("disposal.addSamplesTitle", { number })}
      submitLabel={t("disposal.addToDraft", { number })}
      dirty={selected.length > 0}
      disabled={selected.length === 0}
      close={close}
      submit={async () => {
        await retentionService.addDisposalItems(detail.summary.id, detail.summary.version, selected);
        added();
      }}
    >
      {read.error !== undefined ? (
        <ReadState error={read.error} retry={read.retry} />
      ) : !due ? (
        <ReadState />
      ) : due.length === 0 ? (
        <Typography role="status">{t("disposal.addSamplesEmpty")}</Typography>
      ) : (
        <Stack>
          {due.map((row) => (
            <FormControlLabel
              key={row.id}
              control={
                <Checkbox
                  checked={selected.includes(row.id)}
                  onChange={(e) =>
                    setSelected((previous) =>
                      e.target.checked ? [...previous, row.id] : previous.filter((id) => id !== row.id)
                    )
                  }
                  slotProps={{ input: { "aria-label": t("disposal.selectSampleAria", { number: row.number }) } }}
                />
              }
              label={[row.number, row.itemName, row.batchNumber, row.retentionEndDate ? formatLabCalendarDate(row.retentionEndDate) : null].filter(Boolean).join(" · ")}
            />
          ))}
        </Stack>
      )}
    </RetentionForm>
  );
}
