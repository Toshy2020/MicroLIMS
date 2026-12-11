import { afterEach, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { renderInArabic, resetLanguage } from "../../../i18n/testUtils";
import type { ReviewExceptionItemDto } from "../../../services/reviewExceptionService";
import { ReviewExceptionsPanel } from "./ReviewExceptionsPanel";
import type { ReviewExceptionsState } from "./useReviewExceptions";

afterEach(async () => {
  cleanup();
  await resetLanguage();
});

const item: ReviewExceptionItemDto = {
  key: "k1", group: "Incubation", kind: "ReadOutsideWindow", testOrderId: 1, testCode: "TAMC", summary: "Read 3 h late",
  details: { enteredBy: "Dana", readAtUtc: "2026-12-10T08:00:00Z" }, evidenceRef: null, seen: false, comment: null, tickedAtUtc: null
};

const state: ReviewExceptionsState = {
  status: "ready", items: [item], seenCount: 0, remaining: 1, loadError: null, actionError: null,
  dismissActionError: () => {}, pending: new Set(), drafts: {}, setDraft: () => {}, hasUnsavedDrafts: false,
  discardDrafts: () => {}, setSeen: async () => {}, saveComment: async () => {}, reload: async () => null
};

it("shows the panel in Arabic, with the fixed term for a tick, and no English fallback for known keys", async () => {
  await renderInArabic(
    <MemoryRouter>
      <ReviewExceptionsPanel state={state} highlightKeys={new Set(["k1"])} refusedCount={1} focusRequest={null} />
    </MemoryRouter>,
    ["testingWorkspace"]
  );

  expect(screen.getByRole("heading", { name: "استثناءات المراجعة" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "الحضانة" })).toBeTruthy();
  expect(screen.getByText("شوهد 0 من 1")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "شوهد: TAMC، قراءة خارج نافذة الحضانة" })).toBeTruthy();
  expect(screen.getByText("لم يُشاهد بعد")).toBeTruthy();
  expect(screen.getByText(/ضع علامة على كل بند مميّز/)).toBeTruthy();
  expect(screen.getByText("أدخله")).toBeTruthy();
  expect(screen.getByText("وقت القراءة")).toBeTruthy();
});
