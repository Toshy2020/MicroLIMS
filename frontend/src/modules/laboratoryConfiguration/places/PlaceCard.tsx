import { useState, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  IconButton,
  Menu,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Typography,
  useTheme
} from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { ToneBadge } from "../../../components/StatusBadge";
import type { StatusShape, StatusTone } from "../../../theme/statusTokens";
import type { PlaceLoadState } from "./placesConcurrency";

export interface PlaceCardBadge {
  label: string;
  tone: StatusTone;
  shape?: StatusShape;
}

interface PlaceCardProps {
  id: number;
  title: ReactNode;
  collapsedSummary?: ReactNode;
  badge?: PlaceCardBadge;
  loadState: PlaceLoadState;
  hasLoaded: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  showTestsLabel: string;
  hideTestsLabel: string;
  editLabel: string;
  editAriaLabel: string;
  deleteLabel: string;
  deleteAriaLabel: string;
  deleteDisabled?: boolean;
  deleteDisabledReason?: string;
  onEdit: (opener?: HTMLElement | null) => void;
  onDelete: (opener?: HTMLElement | null) => void;
  onRetry: () => void;
  retryLabel: string;
  failedTitle: string;
  failedBody: string;
  staleBannerText: string;
  lockedReasonText?: string;
  infoBanner?: string | null;
  canViewHistory?: boolean;
  historyLabel?: string;
  menuAriaLabel?: string;
  onHistory?: (opener?: HTMLElement | null) => void;
  children?: ReactNode;
}

export function PlaceCard({
  id,
  title,
  collapsedSummary,
  badge,
  loadState,
  hasLoaded,
  expanded,
  onToggleExpand,
  showTestsLabel,
  hideTestsLabel,
  editLabel,
  editAriaLabel,
  deleteLabel,
  deleteAriaLabel,
  deleteDisabled = false,
  deleteDisabledReason,
  onEdit,
  onDelete,
  onRetry,
  retryLabel,
  failedTitle,
  failedBody,
  staleBannerText,
  lockedReasonText,
  infoBanner,
  canViewHistory = false,
  historyLabel,
  menuAriaLabel,
  onHistory,
  children
}: PlaceCardProps) {
  const theme = useTheme();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  const isFailedInitial = loadState === "failed" && !hasLoaded;
  const isStale = loadState === "failed" && hasLoaded;
  const isLoadingInitial = loadState === "loading" && !hasLoaded;
  const isLocked = loadState !== "loaded";

  const errorTokens = theme.custom.status.detected;
  const borderColor = isFailedInitial || isStale ? errorTokens.border : "divider";
  const headerBg = isFailedInitial ? errorTokens.bg : "background.paper";

  return (
    <Paper
      variant="outlined"
      data-testid={`place-card-${id}`}
      sx={{
        borderRadius: 2,
        overflow: "hidden",
        borderColor
      }}
    >
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.25}
        sx={{
          px: 2.25,
          py: 1.75,
          bgcolor: headerBg,
          alignItems: { xs: "stretch", sm: "center" },
          justifyContent: "space-between"
        }}
      >
        <Box sx={{ minWidth: 0, flexGrow: 1 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 0.5 }}>
            <Typography component="h3" sx={{ fontSize: 15, fontWeight: 700, overflowWrap: "anywhere" }}>
              {title}
            </Typography>
            {badge && <ToneBadge tone={badge.tone} shape={badge.shape} label={badge.label} />}
          </Stack>
          {!expanded && !isFailedInitial && !isLoadingInitial && collapsedSummary && (
            <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 0.5 }}>
              {collapsedSummary}
            </Typography>
          )}
        </Box>

        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", flexShrink: 0 }}>
          {isFailedInitial ? (
            <Button
              size="small"
              variant="outlined"
              onClick={onRetry}
              sx={{
                minHeight: { xs: 44, sm: 32 },
                textTransform: "none",
                fontWeight: 600,
                color: errorTokens.text,
                borderColor: errorTokens.border
              }}
            >
              {retryLabel}
            </Button>
          ) : isLoadingInitial ? null : expanded ? (
            <>
              <Button
                size="small"
                variant="outlined"
                aria-label={editAriaLabel}
                disabled={isLocked}
                onClick={(e) => onEdit(e.currentTarget)}
                sx={{ minHeight: { xs: 44, sm: 32 }, textTransform: "none", fontWeight: 600 }}
              >
                {editLabel}
              </Button>
              <Button
                size="small"
                variant="outlined"
                color="error"
                aria-label={deleteAriaLabel}
                disabled={isLocked || deleteDisabled}
                title={deleteDisabled && deleteDisabledReason ? deleteDisabledReason : undefined}
                onClick={(e) => onDelete(e.currentTarget)}
                sx={{ minHeight: { xs: 44, sm: 32 }, textTransform: "none", fontWeight: 600 }}
              >
                {deleteLabel}
              </Button>
              <Button
                size="small"
                variant="text"
                aria-expanded={true}
                onClick={onToggleExpand}
                sx={{ minHeight: { xs: 44, sm: 32 }, textTransform: "none", fontWeight: 600 }}
              >
                {hideTestsLabel}
              </Button>
            </>
          ) : (
            <Button
              size="small"
              variant="outlined"
              aria-expanded={false}
              onClick={onToggleExpand}
              sx={{ minHeight: { xs: 44, sm: 32 }, textTransform: "none", fontWeight: 600 }}
            >
              {showTestsLabel}
            </Button>
          )}

          {canViewHistory && onHistory && (
            <>
              <IconButton
                size="small"
                aria-label={menuAriaLabel}
                aria-expanded={Boolean(menuAnchor)}
                aria-haspopup="menu"
                onClick={(e) => setMenuAnchor(e.currentTarget)}
                sx={{ minWidth: { xs: 44, sm: 32 }, minHeight: { xs: 44, sm: 32 } }}
              >
                <MoreVertIcon fontSize="small" />
              </IconButton>
              <Menu
                anchorEl={menuAnchor}
                open={Boolean(menuAnchor)}
                onClose={() => setMenuAnchor(null)}
              >
                <MenuItem
                  onClick={() => {
                    const anchor = menuAnchor;
                    setMenuAnchor(null);
                    onHistory(anchor);
                  }}
                >
                  {historyLabel}
                </MenuItem>
              </Menu>
            </>
          )}
        </Stack>
      </Stack>

      {isLoadingInitial && (
        <Box sx={{ px: 2.25, py: 2, borderTop: "1px solid", borderColor: "divider" }}>
          <Skeleton variant="rounded" height={48} />
        </Box>
      )}

      {isFailedInitial && (
        <Box sx={{ px: 2.25, py: 2, borderTop: "1px solid", borderColor: errorTokens.border }}>
          <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: errorTokens.text, mb: 0.5 }}>
            {failedTitle}
          </Typography>
          <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
            {failedBody}
          </Typography>
          {lockedReasonText && (
            <Typography sx={{ fontSize: 12.5, color: "text.secondary", mt: 0.75 }}>
              {lockedReasonText}
            </Typography>
          )}
        </Box>
      )}

      {!isFailedInitial && !isLoadingInitial && isStale && (
        <Box sx={{ px: 2.25, py: 1.25, borderTop: "1px solid", borderColor: "divider" }}>
          <Alert
            severity="warning"
            action={
              <Button color="inherit" size="small" onClick={onRetry} sx={{ minHeight: { xs: 44, sm: "auto" }, textTransform: "none", fontWeight: 600 }}>
                {retryLabel}
              </Button>
            }
          >
            {staleBannerText}
          </Alert>
        </Box>
      )}

      {!isFailedInitial && !isLoadingInitial && expanded && infoBanner && (
        <Box
          sx={{
            px: 2.25,
            py: 1.25,
            borderTop: "1px solid",
            borderColor: "divider",
            bgcolor: "action.hover"
          }}
        >
          <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
            {infoBanner}
          </Typography>
        </Box>
      )}

      {!isFailedInitial && !isLoadingInitial && expanded && children && (
        <Box sx={{ borderTop: "1px solid", borderColor: "divider" }}>
          {children}
        </Box>
      )}
    </Paper>
  );
}
