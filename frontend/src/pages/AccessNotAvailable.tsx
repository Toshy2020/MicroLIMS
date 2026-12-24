import { Button, Paper } from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import { Link } from "react-router-dom";
import { BreadcrumbLabel } from "../components/breadcrumbContext";
import { EmptyState, LabPage } from "../components/lab";
import { useTranslation } from "../i18n";

// Rendered in place at the requested URL when a route or lab guard denies access.
// Keeps the message generic so it never discloses missing permission codes,
// required roles, laboratory membership details, or record identifiers.
export function AccessNotAvailable() {
  const { t } = useTranslation("account");
  return (
    <LabPage title={t("accessNotAvailable.title")} hideStar>
      <BreadcrumbLabel label={t("accessNotAvailable.title")} standalone />
      <Paper variant="outlined">
        <EmptyState
          icon={<LockOutlinedIcon />}
          title={t("accessNotAvailable.heading")}
          description={t("accessNotAvailable.description")}
          action={
            <Button component={Link} to="/my-work" variant="contained">
              {t("accessNotAvailable.goToMyWork")}
            </Button>
          }
        />
      </Paper>
    </LabPage>
  );
}
