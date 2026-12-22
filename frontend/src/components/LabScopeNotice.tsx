import { Alert, AlertTitle, Box, Button, Stack } from "@mui/material";
import { Trans } from "react-i18next";
import { useTranslation } from "../i18n";
import { Ltr } from "./Ltr";

export interface LabScopeOption {
  code: string;
  name: string;
}

export type LabScopeNoticeProps = (
  | {
      kind: "unavailable";
      requestedCode: string;
      options: LabScopeOption[];
      onSelect: (code: string) => void;
    }
  | {
      kind: "empty";
    }
  | {
      kind: "error";
      onRetry: () => void;
      description?: string;
    }
) & {
  /** Heading level for the notice title (use "h1" when the notice replaces the page header). */
  titleComponent?: "h1" | "h2";
};

/**
 * Distinct user-facing notices for unavailable explicit scope, no assigned
 * laboratory sections, and failed section lookup (with Retry).
 * Uses identical neutral wording for unknown and unauthorised codes so it
 * never reveals whether an unknown code exists.
 */
export function LabScopeNotice(props: LabScopeNoticeProps) {
  const { t } = useTranslation("common");
  const titleComponent = props.titleComponent ?? "h2";

  if (props.kind === "error") {
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={props.onRetry}>
            {t("scope.retry")}
          </Button>
        }
      >
        <AlertTitle component={titleComponent} tabIndex={titleComponent === "h1" ? -1 : undefined}>
          {t("scope.errorTitle")}
        </AlertTitle>
        <Box sx={{ overflowWrap: "anywhere" }}>
          {props.description ?? t("scope.errorDescription")}
        </Box>
      </Alert>
    );
  }

  if (props.kind === "empty") {
    return (
      <Alert severity="info" role="status">
        <AlertTitle component={titleComponent} tabIndex={titleComponent === "h1" ? -1 : undefined}>
          {t("scope.emptyTitle")}
        </AlertTitle>
        <Box sx={{ overflowWrap: "anywhere" }}>
          {t("scope.emptyDescription")}
        </Box>
      </Alert>
    );
  }

  return (
    <Alert severity="warning">
      <AlertTitle component={titleComponent} tabIndex={titleComponent === "h1" ? -1 : undefined}>
        {t("scope.unavailableTitle")}
      </AlertTitle>
      <Stack spacing={1.5}>
        <Box sx={{ overflowWrap: "anywhere" }}>
          <Trans
            i18nKey="scope.unavailableDescription"
            ns="common"
            values={{ code: props.requestedCode }}
            components={{ ltr: <Ltr>{null}</Ltr> }}
          />
        </Box>
        {props.options.length > 0 && (
          <Stack
            useFlexGap
            direction="row"
            spacing={1}
            sx={{ flexWrap: "wrap", rowGap: 1, columnGap: 1 }}
          >
            {props.options.map((option) => (
              <Button
                key={option.code}
                variant="outlined"
                color="inherit"
                size="small"
                onClick={() => props.onSelect(option.code)}
                sx={{ maxWidth: "100%", whiteSpace: "normal", textAlign: "start" }}
              >
                {t("scope.chooseLab", { name: option.name })}
              </Button>
            ))}
          </Stack>
        )}
      </Stack>
    </Alert>
  );
}
