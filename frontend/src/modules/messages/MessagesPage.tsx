import { useEffect, useState, useCallback, useRef } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Paper,
  Typography,
  useTheme,
  useMediaQuery
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import { LabPage } from "../../components/lab/LabPage";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useAuth } from "../../contexts/AuthContext";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { i18n, useTranslation } from "../../i18n";
import { serverMessage } from "../../utils/errorMessage";
import { ConversationSummary, DirectMessage } from "./types/messageTypes";
import { messageService } from "./services/messageService";
import { ConversationList } from "./components/ConversationList";
import { ChatWindow } from "./components/ChatWindow";
import { NewConversationDialog } from "./components/NewConversationDialog";

function without<T>(map: Record<number, T>, id: number): Record<number, T> {
  const next = { ...map };
  delete next[id];
  return next;
}

export function MessagesPage() {
  const { t } = useTranslation("messages");
  const theme = useTheme();
  // noSsr: the first render must already know it is a phone, or the first load opens (and marks read) a thread nobody chose.
  const isMobile = useMediaQuery(theme.breakpoints.down("md"), { noSsr: true });
  const { userId } = useAuth();
  const currentUserId = userId ?? undefined;

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [hasLoaded, setHasLoaded] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newDialogOpen, setNewDialogOpen] = useState<boolean>(false);

  // Kept per conversation while the page is open: what was typed, what failed to send and
  // what the server has confirmed. The thread itself is rebuilt for every conversation.
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [sending, setSending] = useState<Record<number, boolean>>({});
  const [sendErrors, setSendErrors] = useState<Record<number, string>>({});
  const [sent, setSent] = useState<Record<number, DirectMessage[]>>({});
  const inFlightRef = useRef(new Set<number>());

  const requestSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const isMobileRef = useRef(isMobile);
  const paneFocusRef = useRef(false);
  const returnFocusRef = useRef<number | null>(null);
  const listRef = useRef<HTMLElement>(null);

  const loadConversations = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    try {
      const data = await messageService.getConversations();
      if (seq <= appliedSeqRef.current) return;
      appliedSeqRef.current = seq;
      setConversations(data);
      setHasLoaded(true);
      setLoadError(null);
      if (data.length > 0 && !isMobileRef.current) {
        setSelectedId((previous) => previous ?? data[0].id);
      }
    } catch (err: unknown) {
      if (seq <= appliedSeqRef.current) return;
      appliedSeqRef.current = seq;
      const apiErr = err as { message?: string };
      setLoadError(serverMessage(err) || apiErr.message || i18n.t("page.loadError", { ns: "messages" }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    isMobileRef.current = isMobile;
    void loadConversations();
  }, [loadConversations, isMobile]);

  useLiveRefresh({
    kind: "messages",
    refetch: loadConversations,
    fallbackMs: 10_000
  });

  // Back on a phone returns to the conversation that was open.
  useEffect(() => {
    if (selectedId !== null || returnFocusRef.current === null) return;
    listRef.current?.querySelector<HTMLElement>(`[data-conversation-id="${returnFocusRef.current}"]`)?.focus();
    returnFocusRef.current = null;
  }, [selectedId]);

  const selectedConversation = conversations.find((c) => c.id === selectedId) || null;

  const handleSelectConversation = (conv: ConversationSummary) => {
    paneFocusRef.current = isMobile;
    setSelectedId(conv.id);
  };

  const handleBack = () => {
    returnFocusRef.current = selectedId;
    setSelectedId(null);
  };

  const handleSend = async (conversationId: number) => {
    const content = (drafts[conversationId] ?? "").trim();
    if (!content || inFlightRef.current.has(conversationId)) return;
    inFlightRef.current.add(conversationId);
    setSending((prev) => ({ ...prev, [conversationId]: true }));
    setSendErrors((prev) => without(prev, conversationId));
    try {
      const msg = await messageService.sendMessage(conversationId, content);
      setSent((prev) => ({ ...prev, [conversationId]: [...(prev[conversationId] ?? []), msg] }));
      setDrafts((prev) => without(prev, conversationId));
      void loadConversations();
    } catch (err: unknown) {
      setSendErrors((prev) => ({ ...prev, [conversationId]: serverMessage(err) ?? "" }));
    } finally {
      inFlightRef.current.delete(conversationId);
      setSending((prev) => without(prev, conversationId));
    }
  };

  const handleConversationCreated = (conv: ConversationSummary) => {
    setNewDialogOpen(false);
    // A list answer asked for before the conversation existed must not remove it again.
    appliedSeqRef.current = requestSeqRef.current;
    setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
    paneFocusRef.current = isMobile;
    setSelectedId(conv.id);
    void loadConversations();
  };

  return (
    <LabPage
      title={t("page.title")}
      subtitle={t("page.subtitle")}
      actions={
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewDialogOpen(true)} sx={{ fontWeight: 600 }}>
          {t("page.newMessage")}
        </Button>
      }
    >
      {loadError !== null && !hasLoaded && <LoadErrorAlert message={loadError} onRetry={() => void loadConversations()} />}
      {loadError !== null && hasLoaded && (
        <Alert
          severity="warning"
          action={<Button color="inherit" size="small" onClick={() => void loadConversations()}>{t("actions.retry", { ns: "common" })}</Button>}
        >
          {t("page.stale")} {loadError}
        </Alert>
      )}

      <Paper
        variant="outlined"
        sx={{
          display: "flex",
          overflow: "hidden",
          borderRadius: 2.5,
          // Leaves room for the page heading and one banner above it. Never under 360px: on a short or zoomed screen the page scrolls and the input stays reachable.
          height: "max(360px, calc(100vh - 290px))"
        }}
      >
        {loading && !hasLoaded ? (
          <Box sx={{ display: "flex", justifyContent: "center", alignItems: "center", width: "100%" }}>
            <CircularProgress size={36} aria-label={t("page.loading")} />
          </Box>
        ) : (
          <>
            <Box
              component="section"
              ref={listRef}
              aria-label={t("list.region")}
              sx={{
                width: { xs: "100%", md: 340 },
                display: { xs: selectedId ? "none" : "flex", md: "flex" },
                borderInlineEnd: { md: "1px solid" },
                borderColor: { md: "divider" },
                flexShrink: 0,
                flexDirection: "column",
                minHeight: 0
              }}
            >
              <ConversationList
                conversations={conversations}
                loaded={hasLoaded}
                selectedId={selectedId}
                onSelect={handleSelectConversation}
                currentUserId={currentUserId}
                unsentIds={Object.keys(sendErrors).map(Number)}
              />
            </Box>

            <Box
              sx={{
                flex: 1,
                display: { xs: selectedId ? "flex" : "none", md: "flex" },
                flexDirection: "column",
                minHeight: 0,
                minWidth: 0
              }}
            >
              {selectedConversation ? (
                <ChatWindow
                  // One thread per conversation: nothing loaded or typed for one can appear in another.
                  key={selectedConversation.id}
                  conversation={selectedConversation}
                  currentUserId={currentUserId}
                  draft={drafts[selectedConversation.id] ?? ""}
                  onDraftChange={(value) => setDrafts((prev) => ({ ...prev, [selectedConversation.id]: value }))}
                  sending={Boolean(sending[selectedConversation.id])}
                  sendError={sendErrors[selectedConversation.id]}
                  onDismissSendError={() => setSendErrors((prev) => without(prev, selectedConversation.id))}
                  sent={sent[selectedConversation.id]}
                  onSend={() => void handleSend(selectedConversation.id)}
                  onBack={isMobile ? handleBack : undefined}
                  onRead={loadConversations}
                  focusHeading={paneFocusRef}
                />
              ) : (
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    height: "100%",
                    p: 4,
                    color: "text.secondary"
                  }}
                >
                  <ChatBubbleOutlineIcon aria-hidden="true" sx={{ fontSize: 56, mb: 1.5 }} />
                  <Typography component="h2" variant="h6" sx={{ fontWeight: 600, mb: 0.5 }}>
                    {t("emptyPane.title")}
                  </Typography>
                  {/* No second New Message button here - the one in the page
                      header is the single place to start a conversation. */}
                  <Typography variant="body2" sx={{ textAlign: "center", maxWidth: 300 }}>
                    {t("emptyPane.body")}
                  </Typography>
                </Box>
              )}
            </Box>
          </>
        )}
      </Paper>

      <NewConversationDialog
        open={newDialogOpen}
        currentUserId={currentUserId}
        onClose={() => setNewDialogOpen(false)}
        onCreated={handleConversationCreated}
      />
    </LabPage>
  );
}
