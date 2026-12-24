import { useState } from "react";
import { useTranslation } from "../../../i18n";
import { Link } from "react-router-dom";
import {
  Card,
  CardContent,
  Box,
  Typography,
  IconButton,
  Menu,
  MenuItem,
  ListItemIcon,
  ListItemText,
  Chip,
  Tooltip
} from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import AttachFileIcon from "@mui/icons-material/AttachFile";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import HistoryIcon from "@mui/icons-material/History";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import { DiscussionPostSummary } from "../types/discussionTypes";
import { DiscussionCategoryBadge } from "./DiscussionCategoryBadge";
import { ImportantBadge } from "./ImportantBadge";
import { AuthorAvatar } from "./AuthorAvatar";
import { formatDateTimeWithTimeZone, formatLabDate } from "../../../utils/formatDate";

interface Props {
  post: DiscussionPostSummary;
  currentUserId?: number;
  canEditAny?: boolean;
  onToggleImportant: (id: number) => void;
  onDelete: (id: number) => void;
  onOpenHistory: (postId: number, postTitle: string) => void;
}

export function DiscussionCard({
  post,
  currentUserId,
  canEditAny,
  onToggleImportant,
  onDelete,
  onOpenHistory
}: Props) {
  const { t } = useTranslation("discussions");
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);
  const canModify = currentUserId === post.authorUserId || canEditAny;
  const handleMenuClose = () => setMenuAnchor(null);
  const meta = { display: "flex", alignItems: "center", gap: 0.5, fontSize: 12.5, fontWeight: 500, color: "text.secondary" };

  return (
    <Card
      variant="outlined"
      sx={{ borderRadius: 2.5, borderColor: post.isImportant ? "warning.main" : "divider", "&:hover": { borderColor: "primary.main" } }}
    >
      <CardContent sx={{ p: 2.5, "&:last-child": { pb: 2.5 } }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 1.5, mb: 1.5 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
            <AuthorAvatar name={post.authorName} size={38} />
            <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
              <Typography sx={{ fontWeight: 700, fontSize: 13.5, color: "text.primary", lineHeight: 1.2 }}>
                {post.authorName}
              </Typography>
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                {post.authorRole} • {formatLabDate(post.createdAt)}
              </Typography>
              {post.isEdited && post.lastEditedAt && (
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {t("card.editedAt", { date: formatDateTimeWithTimeZone(post.lastEditedAt) })}
                </Typography>
              )}
            </Box>
          </Box>

          <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            {post.isImportant && <ImportantBadge label={t("card.important")} />}
            <DiscussionCategoryBadge categoryName={post.categoryName} />
            {post.isEdited && (
              <Tooltip describeChild title={t("card.editedTooltip", { version: post.currentVersion })}>
                <Chip
                  icon={<HistoryIcon sx={{ fontSize: "13px !important" }} />}
                  label={t("card.editedChip", { version: post.currentVersion })}
                  size="small"
                  variant="outlined"
                  onClick={() => onOpenHistory(post.id, post.title)}
                  sx={{ fontSize: 12 }}
                />
              </Tooltip>
            )}
            {canModify && (
              <>
                <IconButton aria-label={t("actions.postActions", { title: post.title })} size="small" onClick={(e) => setMenuAnchor(e.currentTarget)}>
                  <MoreVertIcon fontSize="small" />
                </IconButton>
                <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={handleMenuClose}>
                  <MenuItem component={Link} to={`/discussions/${post.id}`} onClick={handleMenuClose}>
                    <ListItemIcon>
                      <ArrowForwardIcon fontSize="small" />
                    </ListItemIcon>
                    <ListItemText primary={t("actions.openDiscussion")} />
                  </MenuItem>
                  <MenuItem onClick={() => { handleMenuClose(); onToggleImportant(post.id); }}>
                    <ListItemIcon>
                      {post.isImportant ? <StarBorderIcon fontSize="small" /> : <StarIcon fontSize="small" />}
                    </ListItemIcon>
                    <ListItemText primary={post.isImportant ? t("actions.unmarkImportant") : t("actions.markImportant")} />
                  </MenuItem>
                  <MenuItem onClick={() => { handleMenuClose(); onDelete(post.id); }} sx={{ color: "error.main" }}>
                    <ListItemIcon sx={{ color: "error.main" }}>
                      <DeleteOutlineIcon fontSize="small" />
                    </ListItemIcon>
                    <ListItemText primary={t("actions.deleteDiscussion")} />
                  </MenuItem>
                </Menu>
              </>
            )}
          </Box>
        </Box>

        <Typography component="h2" sx={{ fontWeight: 700, fontSize: 16, mb: 1, overflowWrap: "anywhere" }}>
          <Box
            component={Link}
            to={`/discussions/${post.id}`}
            sx={{ color: "text.primary", textDecoration: "none", display: "inline-block", minHeight: 24, "&:hover": { color: "primary.main", textDecoration: "underline" } }}
          >
            {post.title}
          </Box>
        </Typography>

        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
            fontSize: 13.5,
            mb: 2,
            lineHeight: 1.5,
            overflowWrap: "anywhere",
            display: "-webkit-box",
            WebkitLineClamp: 3,
            WebkitBoxOrient: "vertical",
            overflow: "hidden"
          }}
        >
          {post.contentPreview}
        </Typography>

        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2, pt: 1, borderTop: "1px solid", borderColor: "divider" }}>
          <Box component="span" sx={meta}>
            <ChatBubbleOutlineIcon sx={{ fontSize: 16 }} aria-hidden="true" />
            {t("card.comment", { count: post.commentCount })}
          </Box>
          {post.attachmentCount > 0 && (
            <Box component="span" sx={meta}>
              <AttachFileIcon sx={{ fontSize: 16 }} aria-hidden="true" />
              {t("card.attachment", { count: post.attachmentCount })}
            </Box>
          )}
        </Box>
      </CardContent>
    </Card>
  );
}
