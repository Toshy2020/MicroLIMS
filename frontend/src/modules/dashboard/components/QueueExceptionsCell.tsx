import { Box, TableCell, Tooltip } from "@mui/material";
import { useTranslation } from "../../../i18n";
import type { ReviewerQueueItem } from "../types/dashboard";

export function QueueExceptionsCell({ exceptionCount, exceptionGroups }: Pick<ReviewerQueueItem, "exceptionCount" | "exceptionGroups">) {
  const { t } = useTranslation("dashboard");
  return (
    <TableCell sx={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
      {(exceptionCount ?? 0) > 0 ? (
        <Tooltip
          describeChild
          title={(exceptionGroups ?? [])
            .map((g) => `${t(`reviewer.exceptionGroups.${g.group}`, { defaultValue: g.group })}: ${g.count}`)
            .join(", ")}
        >
          <Box
            component="span"
            tabIndex={0}
            role="group"
            aria-label={t("reviewer.exceptionsCell", {
              n: exceptionCount,
              groups: (exceptionGroups ?? [])
                .map((g) => `${t(`reviewer.exceptionGroups.${g.group}`, { defaultValue: g.group })} ${g.count}`)
                .join(", ")
            })}
            sx={{ fontWeight: 700 }}
          >
            {exceptionCount}
          </Box>
        </Tooltip>
      ) : (
        <Box component="span" aria-label={t("reviewer.noExceptions")} role="group">0</Box>
      )}
    </TableCell>
  );
}
