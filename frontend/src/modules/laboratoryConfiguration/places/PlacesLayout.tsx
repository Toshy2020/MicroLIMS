import { useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Menu,
  MenuItem,
  Stack,
  useMediaQuery,
  useTheme
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { LabPage, SummaryTiles, type SummaryTile } from "../../../components/lab";
import { useTranslation } from "../../../i18n";

export interface PlacesActionItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onClick: (opener?: HTMLElement | null) => void;
  disabled?: boolean;
  ariaExpanded?: boolean;
  testId?: string;
}

interface PlacesLayoutProps {
  breadcrumbRoot?: string;
  breadcrumbRootTo?: string;
  breadcrumbCurrent?: string;
  title: string;
  primaryAction: PlacesActionItem;
  secondaryActions: PlacesActionItem[];
  tiles: SummaryTile[];
  failedBanner?: {
    message: string;
    onRetry: () => void;
    retryLabel: string;
  } | null;
  testDefsBanner?: {
    message: string;
    onRetry: () => void;
    retryLabel: string;
  } | null;
  loadErrorBanner?: {
    message: string;
    onRetry: () => void;
    retryLabel: string;
  } | null;
  topSlot?: ReactNode;
  masterSlot: ReactNode;
  detailSlot: ReactNode;
  /** On phone, true shows detail view with a back button; false shows the master list. */
  phoneShowDetail: boolean;
  phoneBackLabel: string;
  onPhoneBack: () => void;
  moreLabel?: string;
}

export function PlacesLayout({
  title,
  primaryAction,
  secondaryActions,
  tiles,
  failedBanner,
  testDefsBanner,
  loadErrorBanner,
  topSlot,
  masterSlot,
  detailSlot,
  phoneShowDetail,
  phoneBackLabel,
  onPhoneBack,
  moreLabel
}: PlacesLayoutProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);

  const resolvedMoreLabel = moreLabel ?? t("itemsRecord.moreActions");

  const actions = isPhone ? (
    <Stack direction="row" spacing={1} sx={{ width: "100%", alignItems: "stretch" }}>
      <Button
        variant="contained"
        startIcon={primaryAction.icon}
        disabled={primaryAction.disabled}
        onClick={(e) => primaryAction.onClick(e.currentTarget)}
        data-testid={primaryAction.testId}
        sx={{
          flex: "1 1 auto",
          minWidth: 0,
          minHeight: 44,
          textTransform: "none",
          fontWeight: 700
        }}
      >
        {primaryAction.label}
      </Button>
      {secondaryActions.length > 0 && (
        <>
          <Button
            ref={moreButtonRef}
            variant="outlined"
            startIcon={<MoreVertIcon />}
            aria-label={resolvedMoreLabel}
            aria-expanded={Boolean(moreAnchor)}
            aria-haspopup="menu"
            onClick={(e) => setMoreAnchor(e.currentTarget)}
            sx={{
              flex: "0 0 auto",
              minHeight: 44,
              px: 1.5,
              textTransform: "none",
              fontWeight: 600,
              whiteSpace: "nowrap"
            }}
          >
            {resolvedMoreLabel}
          </Button>
          <Menu
            anchorEl={moreAnchor}
            open={Boolean(moreAnchor)}
            onClose={() => setMoreAnchor(null)}
          >
            {secondaryActions.map((act) => (
              <MenuItem
                key={act.id}
                disabled={act.disabled}
                onClick={() => {
                  const opener = moreButtonRef.current;
                  setMoreAnchor(null);
                  act.onClick(opener);
                }}
              >
                {act.label}
              </MenuItem>
            ))}
          </Menu>
        </>
      )}
    </Stack>
  ) : (
    <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", alignItems: "center" }}>
      {secondaryActions.map((act) => (
        <Button
          key={act.id}
          variant="outlined"
          startIcon={act.icon}
          disabled={act.disabled}
          aria-expanded={act.ariaExpanded}
          data-testid={act.testId}
          onClick={(e) => act.onClick(e.currentTarget)}
          sx={{ textTransform: "none", fontWeight: 600, whiteSpace: "nowrap" }}
        >
          {act.label}
        </Button>
      ))}
      <Button
        variant="contained"
        startIcon={primaryAction.icon}
        disabled={primaryAction.disabled}
        data-testid={primaryAction.testId}
        onClick={(e) => primaryAction.onClick(e.currentTarget)}
        sx={{ textTransform: "none", fontWeight: 700, whiteSpace: "nowrap" }}
      >
        {primaryAction.label}
      </Button>
    </Stack>
  );

  return (
    <Box sx={{ pb: 4 }}>
      <LabPage
        title={title}
        actions={actions}
        kpis={
          <Stack spacing={1.5}>
            {loadErrorBanner && (
              <Alert
                severity="error"
                role="alert"
                action={
                  <Button color="inherit" size="small" onClick={loadErrorBanner.onRetry} sx={{ minHeight: { xs: 44, sm: "auto" } }}>
                    {loadErrorBanner.retryLabel}
                  </Button>
                }
              >
                {loadErrorBanner.message}
              </Alert>
            )}
            {failedBanner && (
              <Alert
                severity="error"
                role="alert"
                sx={{
                  border: "1px solid",
                  borderColor: theme.custom.status.detected.border,
                  bgcolor: theme.custom.status.detected.bg,
                  color: theme.custom.status.detected.text
                }}
                action={
                  <Button
                    color="inherit"
                    variant="outlined"
                    size="small"
                    onClick={failedBanner.onRetry}
                    sx={{
                      minHeight: { xs: 44, sm: 32 },
                      textTransform: "none",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                      borderColor: theme.custom.status.detected.border
                    }}
                  >
                    {failedBanner.retryLabel}
                  </Button>
                }
              >
                {failedBanner.message}
              </Alert>
            )}
            {testDefsBanner && (
              <Alert
                severity="warning"
                role="alert"
                action={
                  <Button
                    color="inherit"
                    size="small"
                    onClick={testDefsBanner.onRetry}
                    sx={{ minHeight: { xs: 44, sm: "auto" }, textTransform: "none", fontWeight: 600 }}
                  >
                    {testDefsBanner.retryLabel}
                  </Button>
                }
              >
                {testDefsBanner.message}
              </Alert>
            )}
            {topSlot}
            <SummaryTiles tiles={tiles} columns={{ xs: 2, sm: 2, md: 4 }} noMargin />
          </Stack>
        }
      >
        {isPhone ? (
          phoneShowDetail ? (
            <Stack spacing={1.5}>
              <Button
                variant="text"
                startIcon={<ArrowBackIcon />}
                onClick={onPhoneBack}
                sx={{ alignSelf: "flex-start", minHeight: 44, px: 1, textTransform: "none", fontWeight: 600 }}
              >
                {phoneBackLabel}
              </Button>
              {detailSlot}
            </Stack>
          ) : (
            masterSlot
          )
        ) : (
          <Box sx={{ display: "grid", gridTemplateColumns: "300px minmax(0, 1fr)", gap: 2.5, alignItems: "start" }}>
            {masterSlot}
            {detailSlot}
          </Box>
        )}
      </LabPage>
    </Box>
  );
}
