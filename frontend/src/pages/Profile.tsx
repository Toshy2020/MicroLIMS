import { useEffect, useState, type ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";
import { Paper, Typography, Box, Button } from "@mui/material";
import { LabPage } from "../components/lab/LabPage";
import { LoadErrorAlert } from "../components/LoadErrorAlert";
import { SectionTitle } from "../components/SectionTitle";
import { DialogBodySkeleton } from "../components/DialogBodySkeleton";
import { DraftGuard } from "../components/DraftGuard";
import { authenticationService } from "../modules/authentication/services/authenticationService";
import { ProfileSecuritySection } from "../modules/authentication/components/ProfileSecuritySection";
import { CurrentUserInfo } from "../modules/authentication/types/authTypes";
import { NotificationPreferences } from "../modules/notifications/NotificationPreferences";
import { NotificationMandatoryPanel } from "../modules/notifications/NotificationMandatoryPanel";
import { formatRoleName } from "../utils/userDisplay";
import { formatDateTimeWithTimeZone } from "../utils/formatDate";
import { useTranslation } from "../i18n";
import { Ltr } from "../components/Ltr";

function Field({ label, value, action }: { label: string; value: ReactNode; action?: ReactNode }) {
  return (
    <Box sx={{ mb: 1.5, "&:last-of-type": { mb: 0 } }}>
      <Typography component="dt" variant="caption" sx={{ color: "text.secondary" }}>{label}</Typography>
      <Box component="dd" sx={{ m: 0, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
        <Typography component="span" sx={{ fontWeight: 600, minWidth: 0, overflowWrap: "anywhere" }}>{value}</Typography>
        {action}
      </Box>
    </Box>
  );
}

// Read-only - in a GMP system, users don't self-serve name/role changes;
// an administrator does that via the Users module.
export function ProfilePage() {
  const { t } = useTranslation("account");
  const [info, setInfo] = useState<CurrentUserInfo | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [prefsRefreshKey, setPrefsRefreshKey] = useState(0);
  const [prefsDirty, setPrefsDirty] = useState(false);
  const [mandatoryDirty, setMandatoryDirty] = useState(false);

  useEffect(() => {
    // An answer that arrives after the page is left, or after a newer attempt, is dropped.
    let active = true;
    setLoadFailed(false);
    authenticationService
      .me()
      .then((data) => {
        if (active) setInfo(data);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  return (
    <LabPage title={t("profile.title")} subtitle={t("profile.subtitle")}>
      {/* Two columns only where both fit beside the menu; the page reads account first either way. */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 440px) minmax(0, 680px)" }, columnGap: 3, alignItems: "start" }}>
        <Box sx={{ minWidth: 0, maxWidth: { xs: 680, lg: "none" } }}>
          <SectionTitle>{t("profile.accountSection")}</SectionTitle>
          {loadFailed ? (
            <LoadErrorAlert message={t("profile.loadFailed")} onRetry={() => setReloadNonce((n) => n + 1)} />
          ) : !info ? (
            <Paper sx={{ p: 2.5 }}>
              <DialogBodySkeleton blocks={4} blockHeight={32} />
            </Paper>
          ) : (
            <Paper component="dl" sx={{ p: 2.5, m: 0 }}>
              <Field label={t("profile.fullName")} value={info.fullName} />
              <Field label={t("profile.userId")} value={<Ltr>{info.username}</Ltr>} />
              <Field label={t("profile.role")} value={formatRoleName(info.role, info.roleName, t)} />
              <Field label={t("profile.lastLogin")} value={info.lastLoginAt ? <Ltr>{formatDateTimeWithTimeZone(info.lastLoginAt)}</Ltr> : t("profile.never")} />
              <Field
                label={t("profile.passwordLastChanged")}
                value={info.passwordChangedAt ? <Ltr>{formatDateTimeWithTimeZone(info.passwordChangedAt)}</Ltr> : t("profile.never")}
                action={
                  <Button component={RouterLink} to="/change-password" variant="outlined" size="small">
                    {info.signInMethod === "Directory" ? t("changePassword.signingTitle") : t("changePassword.title")}
                  </Button>
                }
              />
            </Paper>
          )}
        </Box>
        <ProfileSecuritySection />
      </Box>
      <Box>
        <NotificationPreferences refreshKey={prefsRefreshKey} onDirtyChange={setPrefsDirty} />
        <NotificationMandatoryPanel
          onSaved={() => setPrefsRefreshKey((n) => n + 1)}
          onDirtyChange={setMandatoryDirty}
        />
        {/* One guard for both panels: the router allows only one blocker at a time. */}
        <DraftGuard dirty={prefsDirty || mandatoryDirty} />
      </Box>
    </LabPage>
  );
}
