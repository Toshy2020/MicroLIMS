import { useCallback, useEffect, useRef, useState, KeyboardEvent, RefObject } from "react";
import {
  Alert,
  Avatar,
  Box,
  Button,
  CircularProgress,
  Divider,
  IconButton,
  TextField,
  Tooltip,
  Typography
} from "@mui/material";
import SendIcon from "@mui/icons-material/Send";
import GroupIcon from "@mui/icons-material/Group";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { visuallyHidden } from "@mui/utils";
import { ConversationSummary, DirectMessage } from "../types/messageTypes";
import { messageService } from "../services/messageService";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useLiveRefresh } from "../../../hooks/useLiveRefresh";
import { useTranslation } from "../../../i18n";
import { serverMessage } from "../../../utils/errorMessage";
import { formatLabDate, formatLabTime } from "../../../utils/formatDate";

interface Props {
  conversation: ConversationSummary;
  currentUserId?: number;
  draft: string;
  onDraftChange: (value: string) => void;
  sending: boolean;
  // Present when the last send failed; holds the server's explanation, which may be empty.
  sendError?: string;
  onDismissSendError: () => void;
  // Messages the server confirmed for this conversation during this visit to the page.
  sent?: DirectMessage[];
  onSend: () => void;
  onBack?: () => void;
  // The server has confirmed this conversation as read.
  onRead: () => void;
  // True when the reader just chose this conversation on a phone.
  focusHeading: RefObject<boolean>;
}

// How close to the end of the thread still counts as reading the newest messages.
const BOTTOM_SLACK = 40;

export function ChatWindow({
  conversation, currentUserId, draft, onDraftChange, sending, sendError, onDismissSendError,
  sent, onSend, onBack, onRead, focusHeading
}: Props) {
  const { t } = useTranslation("messages");
  const [loaded, setLoaded] = useState<DirectMessage[] | null>(null);
  // Null when the last load worked; otherwise the server's explanation, which may be empty.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [markReadFailed, setMarkReadFailed] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const aliveRef = useRef(true);
  const requestSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const newestSeenRef = useRef<number | null>(null);
  const markedRef = useRef<number | null | undefined>(null);
  const unreadRef = useRef(conversation.unreadCount);
  const markingRef = useRef(false);
  const markAgainRef = useRef<number | undefined>(undefined);
  const threadRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const atBottomRef = useRef(true);
  const scrolledToRef = useRef<number | null>(null);

  useEffect(() => {
    unreadRef.current = conversation.unreadCount;
  }, [conversation.unreadCount]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    headingRef.current?.focus();
  }, [focusHeading]);

  // One request at a time: two at the same moment collide on the server and one is refused.
  const markRead = useCallback(async (newest: number | undefined) => {
    if (markingRef.current) {
      markAgainRef.current = newest;
      return;
    }
    markingRef.current = true;
    let current = newest;
    try {
      for (;;) {
        markAgainRef.current = undefined;
        try {
          await messageService.markAsRead(conversation.id);
        } catch (err: unknown) {
          // Refused as a conflict: another window of this reader marked it at the same moment.
          if ((err as { response?: { status?: number } }).response?.status !== 409) {
            if (aliveRef.current) setMarkReadFailed(true);
            return;
          }
        }
        if (aliveRef.current) setMarkReadFailed(false);
        // The unread count comes from the server, asked again once it has confirmed.
        if (markedRef.current !== current || unreadRef.current > 0) {
          markedRef.current = current;
          onRead();
        }
        // Go round again only for a message that arrived while the request was under way.
        const next: number | undefined = markAgainRef.current;
        if (!aliveRef.current || next === undefined || next === current) return;
        current = next;
      }
    } finally {
      markingRef.current = false;
    }
  }, [conversation.id, onRead]);

  const loadMessages = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    const outOfDate = () => !aliveRef.current || seq < appliedSeqRef.current;
    let list: DirectMessage[];
    try {
      list = await messageService.getMessages(conversation.id);
    } catch (err: unknown) {
      if (outOfDate()) return;
      appliedSeqRef.current = seq;
      setLoadError(serverMessage(err) ?? "");
      return;
    }
    // A thread that was left, or an answer older than one already shown, changes nothing and reads nothing.
    if (outOfDate()) return;
    appliedSeqRef.current = seq;

    const newest = list.length ? list[list.length - 1].id : undefined;
    const seen = newestSeenRef.current;
    if (seen !== null) {
      const arrived = list.filter((m) => m.id > seen && m.senderUserId !== currentUserId);
      if (arrived.length === 1) {
        setAnnouncement(t("chat.newMessageFrom", { name: arrived[0].senderName, content: arrived[0].content }));
      } else if (arrived.length > 1) {
        setAnnouncement(t("chat.newMessages", { count: arrived.length }));
      }
    }
    newestSeenRef.current = newest ?? 0;
    setLoaded(list);
    setLoadError(null);

    await markRead(newest);
  }, [conversation.id, currentUserId, markRead, t]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useLiveRefresh({
    kind: "messages",
    refetch: loadMessages,
    fallbackMs: 6_000
  });

  const newestLoaded = loaded?.length ? loaded[loaded.length - 1].id : 0;
  const messages = [...(loaded ?? []), ...(sent ?? []).filter((m) => m.id > newestLoaded)];
  const newestShown = messages.length ? messages[messages.length - 1].id : null;

  // Follow the thread when it opens, after the reader's own send, or when they are already at the end.
  useEffect(() => {
    const thread = threadRef.current;
    if (!thread || newestShown === null || newestShown === scrolledToRef.current) return;
    const opening = scrolledToRef.current === null;
    scrolledToRef.current = newestShown;
    if (!opening && !atBottomRef.current) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (typeof thread.scrollTo === "function") {
      thread.scrollTo({ top: thread.scrollHeight, behavior: opening || reduced ? "auto" : "smooth" });
    } else {
      thread.scrollTop = thread.scrollHeight;
    }
  }, [newestShown]);

  const handleScroll = () => {
    const thread = threadRef.current;
    if (thread) atBottomRef.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight <= BOTTOM_SLACK;
  };

  const handleSend = () => {
    if (!draft.trim() || sending) return;
    atBottomRef.current = true;
    onSend();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Enter that confirms an input method composition (Arabic, Chinese...) is not "send".
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    handleSend();
  };

  const retry = () => {
    headingRef.current?.focus();
    void loadMessages();
  };

  const otherParticipant = conversation.participants.find((p) => p.userId !== currentUserId);
  const displayTitle = conversation.title || otherParticipant?.fullName || t("chat.fallbackTitle");
  const initial = displayTitle.charAt(0).toUpperCase();

  const participantsTooltip = conversation.participants
    .map((p) => `${p.fullName} (${p.roleName})`)
    .join(", ");

  const loadErrorText = loadError === null ? "" : `${t("chat.loadError")} ${loadError}`.trim();

  return (
    <Box
      component="section"
      aria-label={t("chat.region", { name: displayTitle })}
      sx={{ display: "flex", flexDirection: "column", height: "100%", width: "100%", minHeight: 0 }}
    >
      <Box
        sx={{
          p: 1.5,
          px: 2,
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          borderBottom: "1px solid",
          borderColor: "divider",
          flexShrink: 0
        }}
      >
        {onBack && (
          <IconButton aria-label={t("chat.back")} onClick={onBack} size="small" sx={{ display: { md: "none" } }}>
            <ArrowBackIcon fontSize="small" />
          </IconButton>
        )}

        <Avatar
          aria-hidden="true"
          sx={{ width: 38, height: 38, bgcolor: "primary.main", color: "primary.contrastText", fontWeight: 700, fontSize: 14 }}
        >
          {conversation.isGroup ? <GroupIcon fontSize="small" /> : initial}
        </Avatar>

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography ref={headingRef} component="h2" tabIndex={-1} sx={{ fontWeight: 700, fontSize: 14, color: "text.primary" }} noWrap>
            {displayTitle}
          </Typography>
          <Tooltip title={participantsTooltip}>
            <Typography tabIndex={0} sx={{ fontSize: 12, color: "text.secondary" }} noWrap>
              {conversation.isGroup
                ? t("chat.members", {
                    count: conversation.participants.length,
                    names: conversation.participants.map((p) => p.fullName).join(", ")
                  })
                : otherParticipant?.jobTitle
                ? t("chat.jobRole", { jobTitle: otherParticipant.jobTitle, roleName: otherParticipant.roleName })
                : otherParticipant?.roleName || t("chat.colleague")}
            </Typography>
          </Tooltip>
        </Box>
      </Box>

      {loadError !== null && loaded === null && <LoadErrorAlert sx={{ m: 1, flexShrink: 0 }} message={loadErrorText} onRetry={retry} />}
      {loadError !== null && loaded !== null && (
        <Alert
          severity="warning"
          sx={{ m: 1, flexShrink: 0 }}
          action={<Button color="inherit" size="small" onClick={retry}>{t("actions.retry", { ns: "common" })}</Button>}
        >
          {t("chat.stale")} {loadError}
        </Alert>
      )}
      {markReadFailed && (
        <Typography role="status" sx={{ px: 2, pt: 1, fontSize: 12, color: "text.secondary" }}>
          {t("chat.markReadError")}
        </Typography>
      )}

      {/* New messages are announced by the status line below, so opening a thread does not read it all out. */}
      <Box
        ref={threadRef}
        role="log"
        aria-live="off"
        aria-label={t("chat.logLabel", { name: displayTitle })}
        tabIndex={0}
        onScroll={handleScroll}
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          p: 2,
          display: "flex",
          flexDirection: "column",
          bgcolor: (theme) => theme.custom.surface.sunken
        }}
      >
        {loaded === null && loadError === null && (
          <Box sx={{ display: "flex", justifyContent: "center", my: "auto" }}>
            <CircularProgress size={30} aria-label={t("chat.loading")} />
          </Box>
        )}
        {loaded !== null && messages.length === 0 && (
          <Box sx={{ textAlign: "center", my: "auto", py: 6, color: "text.secondary" }}>
            <Typography variant="body2">{t("chat.noMessages")}</Typography>
            <Typography variant="caption">{t("chat.sayHello")}</Typography>
          </Box>
        )}
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "flex", flexDirection: "column", gap: 1.5 }}>
          {messages.map((m, index) => {
            const isMine = m.senderUserId === currentUserId;
            const day = formatLabDate(m.createdAt);
            const newDay = index === 0 || formatLabDate(messages[index - 1].createdAt) !== day;
            const showName = !isMine && conversation.isGroup;

            return (
              <Box component="li" key={m.id} sx={{ display: "flex", flexDirection: "column" }}>
                {newDay && (
                  <Typography component="h3" sx={{ alignSelf: "center", fontSize: 12, fontWeight: 700, color: "text.secondary", mb: 1 }}>
                    {day}
                  </Typography>
                )}
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: isMine ? "flex-end" : "flex-start",
                    alignSelf: isMine ? "flex-end" : "flex-start",
                    maxWidth: { xs: "90%", sm: "75%" },
                    minWidth: 0
                  }}
                >
                  {showName ? (
                    <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", mb: 0.25, px: 1 }}>
                      {m.senderName}
                    </Typography>
                  ) : (
                    <Box component="span" sx={visuallyHidden}>{isMine ? t("chat.you") : m.senderName}</Box>
                  )}

                  <Box
                    sx={{
                      p: 1.5,
                      px: 1.75,
                      borderRadius: 2.5,
                      bgcolor: isMine ? "primary.main" : "background.paper",
                      color: isMine ? "primary.contrastText" : "text.primary",
                      border: "1px solid",
                      borderColor: isMine ? "primary.main" : "divider",
                      overflowWrap: "anywhere",
                      maxWidth: "100%"
                    }}
                  >
                    <Typography sx={{ fontSize: 13.5, whiteSpace: "pre-wrap", lineHeight: 1.45 }}>
                      {m.content}
                    </Typography>
                  </Box>

                  <Typography
                    component="time"
                    dateTime={m.createdAt}
                    sx={{ fontSize: 12, color: "text.secondary", mt: 0.25, px: 0.75, fontVariantNumeric: "tabular-nums" }}
                  >
                    {formatLabTime(m.createdAt)}
                  </Typography>
                </Box>
              </Box>
            );
          })}
        </Box>
      </Box>
      <Box component="p" role="status" sx={visuallyHidden}>{announcement}</Box>

      <Divider />
      {sendError !== undefined && (
        <Alert severity="error" onClose={onDismissSendError} sx={{ mx: 1.5, mt: 1, flexShrink: 0 }}>
          {t("chat.sendError")} {sendError}
        </Alert>
      )}
      <Box sx={{ p: 1.5, display: "flex", alignItems: "flex-start", gap: 1, flexShrink: 0 }}>
        <TextField
          placeholder={t("chat.placeholder")}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={handleKeyDown}
          fullWidth
          multiline
          maxRows={4}
          size="small"
          helperText={t("chat.keys")}
          sx={{ "& .MuiOutlinedInput-root": { borderRadius: 2 } }}
          // Read-only, not disabled, while sending: focus stays in the box.
          slotProps={{ htmlInput: { "aria-label": t("chat.inputLabel"), readOnly: sending } }}
        />
        <IconButton
          aria-label={t("chat.sendAria")}
          color="primary"
          onClick={handleSend}
          disabled={!draft.trim() || sending}
          sx={{
            bgcolor: "primary.main",
            color: "primary.contrastText",
            "&:hover": { bgcolor: "primary.dark" },
            "&.Mui-disabled": { bgcolor: "action.disabledBackground", color: "action.disabled" },
            p: 1.25
          }}
        >
          {sending ? <CircularProgress size={20} color="inherit" aria-label={t("dialog.sending")} /> : <SendIcon fontSize="small" />}
        </IconButton>
      </Box>
    </Box>
  );
}
