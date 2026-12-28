import { useState } from "react";
import {
  Box,
  List,
  ListItem,
  ListItemButton,
  ListItemAvatar,
  ListItemText,
  Avatar,
  Typography,
  Badge,
  TextField,
  InputAdornment,
  Divider
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import GroupIcon from "@mui/icons-material/Group";
import { ConversationSummary } from "../types/messageTypes";
import { visuallyHidden } from "@mui/utils";
import { useTranslation } from "../../../i18n";
import { formatLabDate, formatLabTime } from "../../../utils/formatDate";

interface Props {
  conversations: ConversationSummary[];
  // False until a list has arrived: an unloaded list is not an empty one.
  loaded: boolean;
  // Conversations holding a message that failed to send.
  unsentIds: number[];
  selectedId: number | null;
  onSelect: (conv: ConversationSummary) => void;
  currentUserId?: number;
}

export function ConversationList({ conversations, loaded, unsentIds, selectedId, onSelect, currentUserId }: Props) {
  const { t } = useTranslation("messages");
  const [filter, setFilter] = useState<string>("");

  const filtered = conversations.filter((c) => {
    if (!filter.trim()) return true;
    const query = filter.toLowerCase();
    const titleMatch = c.title?.toLowerCase().includes(query);
    const participantMatch = c.participants.some(
      (p) => p.fullName.toLowerCase().includes(query) || p.username.toLowerCase().includes(query)
    );
    const lastMsgMatch = c.lastMessage?.content.toLowerCase().includes(query);
    return Boolean(titleMatch || participantMatch || lastMsgMatch);
  });

  const formatTimestamp = (dateStr: string) => {
    const d = new Date(dateStr);
    const now = new Date();
    const isToday =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();

    return isToday ? formatLabTime(d) : formatLabDate(d);
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", width: "100%" }}>
      {/* Search Filter */}
      <Box sx={{ p: 1.5, pb: 1 }}>
        <TextField
          placeholder={t("list.filterPlaceholder")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          size="small"
          fullWidth
          slotProps={{ htmlInput: { "aria-label": t("list.filterLabel") },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
                </InputAdornment>
              )
            }
          }}
        />
      </Box>
      <Divider />

      {/* List */}
      {filtered.length === 0 && loaded && (
        <Typography role="status" sx={{ p: 3, textAlign: "center", color: "text.secondary", fontSize: 13 }}>
          {conversations.length === 0
            ? t("list.empty")
            : t("list.noMatch")}
        </Typography>
      )}
      <List sx={{ flex: 1, minHeight: 0, overflowY: "auto", p: 0.5 }}>
          {filtered.map((c) => {
            const isSelected = c.id === selectedId;
            const otherParticipant = c.participants.find((p) => p.userId !== currentUserId);
            const displayTitle = c.title || otherParticipant?.fullName || t("list.fallbackTitle");
            const initial = displayTitle.charAt(0).toUpperCase();

            return (
              <ListItem key={c.id} disablePadding>
              <ListItemButton
                data-conversation-id={c.id}
                aria-current={isSelected ? "true" : undefined}
                selected={isSelected}
                onClick={() => onSelect(c)}
                sx={{
                  borderRadius: 2,
                  mb: 0.5,
                  alignItems: "flex-start",
                  py: 1.25,
                  px: 1.5,
                  "&.Mui-selected": {
                    bgcolor: "action.selected",
                    borderLeft: "3px solid",
                    borderColor: "primary.main"
                  }
                }}
              >
                <ListItemAvatar sx={{ minWidth: 44 }}>
                  <Badge badgeContent={c.unreadCount} color="error" overlap="circular" slotProps={{ badge: { "aria-hidden": true } }}>
                    <Avatar
                      aria-hidden="true"
                      sx={{
                        width: 36,
                        height: 36,
                        bgcolor: "primary.main",
                        color: "primary.contrastText",
                        fontSize: 13,
                        fontWeight: 700
                      }}
                    >
                      {c.isGroup ? <GroupIcon fontSize="small" /> : initial}
                    </Avatar>
                  </Badge>
                </ListItemAvatar>
                <ListItemText
                  primary={
                    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 0.25 }}>
                      <Typography
                        sx={{
                          fontWeight: c.unreadCount > 0 ? 800 : isSelected ? 700 : 600,
                          fontSize: 13,
                          color: "text.primary",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          minWidth: 0
                        }}
                        title={displayTitle}
                      >
                        {displayTitle}
                      </Typography>
                      <Typography sx={{ fontSize: 12, color: "text.secondary", flexShrink: 0, ml: 1, fontVariantNumeric: "tabular-nums" }}>
                        {formatTimestamp(c.lastMessageAt)}
                      </Typography>
                    </Box>
                  }
                  secondary={
                    <>
                    {c.unreadCount > 0 && (
                      <Box component="span" sx={visuallyHidden}>{t("list.unread", { count: c.unreadCount })}</Box>
                    )}
                    {unsentIds.includes(c.id) && (
                      <Typography component="span" sx={{ display: "block", fontSize: 12, fontWeight: 700, color: "error.main" }}>
                        {t("list.notSent")}
                      </Typography>
                    )}
                    <Typography
                      variant="body2"
                      sx={{
                        fontSize: 12,
                        color: c.unreadCount > 0 ? "text.primary" : "text.secondary",
                        fontWeight: c.unreadCount > 0 ? 600 : 400,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap"
                      }}
                    >
                      {c.lastMessage
                        ? t("list.lastMessage", {
                            prefix: c.lastMessage.senderUserId === currentUserId ? t("list.you") : "",
                            content: c.lastMessage.content
                          })
                        : t("list.noMessagesYet")}
                    </Typography>
                    </>
                  }
                  slotProps={{ primary: { component: "div" }, secondary: { component: "div" } }}
                />
              </ListItemButton>
              </ListItem>
            );
          })}
      </List>
    </Box>
  );
}
