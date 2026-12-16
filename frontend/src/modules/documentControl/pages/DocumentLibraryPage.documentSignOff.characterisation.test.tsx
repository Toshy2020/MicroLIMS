import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, AxiosHeaders, type AxiosResponse } from "axios";
import { MemoryRouter, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider, type Role } from "../../../contexts/AuthContext";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { DocumentMasterSummaryDto } from "../types/documentControlTypes";
import { DocumentLibraryPage } from "./DocumentLibraryPage";

const adapter = apiClient.defaults.adapter;
const title = "VOID DOCUMENT MASTER";
const refusal = "This record was changed by someone else while you were working on it. Nothing was saved - reload it and make your change again.";
const draft: DocumentMasterSummaryDto = {
  id: 861, microLimsDocumentId: "DOC-0861", companyDocumentCode: "WI-861", title: "Unused work instruction",
  documentTypeId: 1, documentTypeName: "Work Instruction", documentTypeCode: "WI", departmentId: 1,
  departmentName: "Quality", sectionId: 1, sectionName: "Document Control", sectionIds: [1],
  sectionNames: ["Document Control"], documentOwnerUserId: 43, documentOwnerUserName: "Record Owner",
  confidentiality: "Internal", category: null, recordOrigin: "Native", recordStatus: "Active",
  currentEffectiveRevisionId: null, currentRevisionNumber: "01", currentRevisionStatus: "Draft",
  effectiveDate: null, nextReviewDate: null, hasControlledPdf: false, hasSourceFile: false,
  createdAt: "2026-06-01T10:00:00Z"
};

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = adapter;
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

function Location() {
  const { pathname } = useLocation();
  return <output aria-label="Current page">{pathname}</output>;
}

function openLibrary(role: Role) {
  const rows: DocumentMasterSummaryDto[] = [
    draft,
    { ...draft, id: 862, microLimsDocumentId: "DOC-0862", companyDocumentCode: "WI-862", title: "Effective work instruction",
      currentRevisionStatus: "Effective", currentEffectiveRevisionId: 962 },
    { ...draft, id: 863, microLimsDocumentId: "DOC-0863", companyDocumentCode: "WI-863", title: "Already voided work instruction",
      recordStatus: "Void" }
  ];
  const writes: { method: string | undefined; url: string | undefined; headers: object; body: unknown }[] = [];
  const pending: ((status: number, value: unknown) => void)[] = [];
  const reads: ((value: DocumentMasterSummaryDto[]) => void)[] = [];
  let initialLibraryRead = true;
  apiClient.defaults.adapter = config => {
    const reply = (status: number, data: unknown): AxiosResponse => ({
      config, status, statusText: String(status), headers: new AxiosHeaders(),
      data: status < 400 ? { data } : { message: data }
    });
    if (config.method !== "get") {
      const body: unknown = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
      writes.push({ method: config.method, url: config.url, headers: { ...config.headers.toJSON() }, body });
      return new Promise((resolve, reject) => {
        pending.push((status, value) => {
          const response = reply(status, value);
          if (status < 400) resolve(response);
          else reject(new AxiosError("Request refused", undefined, config, undefined, response));
        });
      });
    }
    if (config.url === "/document-control/library") {
      if (initialLibraryRead) {
        initialLibraryRead = false;
        return Promise.resolve(reply(200, { items: rows, totalCount: 3 }));
      }
      return new Promise(resolve => {
        reads.push(items => resolve(reply(200, { items, totalCount: items.length })));
      });
    }
    return Promise.resolve(reply(200, []));
  };
  signInForTest(44);
  localStorage.setItem("microlims_role", role);
  const user = userEvent.setup();
  render(<PinnedLightTheme><MemoryRouter initialEntries={["/document-control/library"]}><AuthProvider>
    <DocumentLibraryPage /><Location /><Toaster />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  return { user, writes, pending, reads };
}

it("GMP QUESTION: the library controller voids with an unsigned reason and sees the updated server row after refetch", async () => {
  const { user, writes, pending, reads } = openLibrary("SectionHead");
  const entry = await screen.findByRole("button", { name: "Void document master WI-861" });
  expect(screen.getByRole("row", { name: /Effective work instruction/ }).textContent).toContain("Effective");
  expect(screen.getByRole("row", { name: /Already voided work instruction/ }).textContent).toContain("VOID");
  expect(screen.queryByRole("button", { name: "Void document master WI-862" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Void document master WI-863" })).toBeNull();
  await user.click(entry);
  const dialog = () => within(screen.getByRole("dialog", { name: title }));
  const reason = () => dialog().getByRole("textbox", { name: /State the regulatory/ });
  const submit = () => dialog().getByRole("button", { name: "Confirm Void Record" });
  const expectPending = () => {
    expect(dialog().getByRole("button", { name: "Voiding Record..." })).toHaveProperty("disabled", true);
    expect(reason()).toHaveProperty("disabled", true);
    expect(dialog().getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog", { name: "21 CFR Part 11 Electronic Signature" })).toBeNull();
    expect(reads).toHaveLength(0);
    const pendingRow = screen.getByRole("row", { name: /Unused work instruction/, hidden: true });
    expect(pendingRow.textContent).toContain("Draft");
    expect(within(pendingRow).queryByText("VOID")).toBeNull();
    expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  };
  await user.type(reason(), "            ");
  expect(submit()).toHaveProperty("disabled", true);
  await user.clear(reason());
  await user.type(reason(), " 123456789 ");
  expect(submit()).toHaveProperty("disabled", true);
  expect(writes).toEqual([]);
  await user.clear(reason());
  await user.type(reason(), " 1234567890 ");
  const expected = {
    method: "post", url: "/document-control/documents/861/void",
    headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json", Authorization: "Bearer h.e30=.s" },
    body: { reason: "1234567890" }
  };
  await user.click(submit());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([expected]);
  expectPending();
  vi.useFakeTimers();
  try {
    await act(async () => pending[0](409, refusal));
    expect(dialog().getByText(refusal).closest('[role="alert"]')?.textContent).toBe(refusal);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  } finally {
    vi.useRealTimers();
  }
  expect(dialog().getByText(refusal).closest('[role="alert"]')?.textContent).toBe(refusal);
  expect(reason()).toHaveProperty("value", " 1234567890 ");
  expect(reads).toHaveLength(0);
  await user.click(submit());
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes).toStrictEqual([expected, expected]);
  expectPending();
  await act(async () => pending[1](200, { ...draft, recordStatus: "Void" }));
  await waitFor(() => expect(reads).toHaveLength(1));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());
  expect(screen.queryByText("Server-confirmed library entry")).toBeNull();
  await act(async () => reads[0]([{ ...draft, title: "Server-confirmed library entry", recordStatus: "Void" }]));
  const row = await screen.findByRole("row", { name: /Server-confirmed library entry/ });
  expect(within(row).getByText("VOID").textContent).toBe("VOID");
  expect(within(row).queryByRole("button", { name: "Void document master WI-861" })).toBeNull();
  expect(screen.getByLabelText("Current page").textContent).toBe("/document-control/library");
  expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  expect(writes).toHaveLength(2);
});

it("hides the library void entry from a System Administrator", async () => {
  const { writes, reads } = openLibrary("SystemAdministrator");
  await screen.findByRole("row", { name: /Unused work instruction/ });
  expect(screen.queryByRole("button", { name: "Void document master WI-861" })).toBeNull();
  expect(writes).toEqual([]);
  expect(reads).toEqual([]);
});
