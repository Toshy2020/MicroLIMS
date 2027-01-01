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
const title = "Void document";
const refusal = "This record was changed by someone else while you were working on it. Nothing was saved - reload it and make your change again.";
const draft: DocumentMasterSummaryDto = {
  id: 861, microLimsDocumentId: "DOC-0861", companyDocumentCode: "WI-861", title: "Unused work instruction",
  documentTypeId: 1, documentTypeName: "Work Instruction", documentTypeCode: "WI", departmentId: 1,
  departmentName: "Quality", sectionId: 1, sectionName: "Document Control", sectionIds: [1],
  sectionNames: ["Document Control"], documentOwnerUserId: 43, documentOwnerName: "Record Owner",
  confidentiality: "Internal", category: null, recordOrigin: "Native", recordStatus: "Active",
  currentEffectiveRevisionId: null, currentEffectiveRevisionNumber: null, currentRevisionStatus: "Draft",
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
  // The window loads the record first: its facts are shown and its version is sent.
  const record = {
    ...draft, version: 42, createdByName: "Record Owner", keywords: [], assignments: [],
    revisions: [{ id: 961, revisionNumber: "01", revisionSequence: 1, revisionStatus: "Draft", files: [] }]
  };
  const counts = { all: 2, inWork: 1, draft: 1, scheduled: 0, effective: 1, reviewOverdue: 0, void: 1, noPdf: 2, obsolete: 0 };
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
        return Promise.resolve(reply(200, { items: rows, totalCount: 3, counts }));
      }
      return new Promise(resolve => {
        reads.push(items => resolve(reply(200, { items, totalCount: items.length, counts })));
      });
    }
    if (config.url === "/document-control/documents/861") return Promise.resolve(reply(200, record));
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
  // Approved design: voiding is in the row menu.
  await screen.findByRole("row", { name: /Unused work instruction/ });
  const openMenu = async (code: string) => user.click(screen.getByRole("button", { name: `Row actions for ${code}` }));
  const closeMenu = async () => user.keyboard("{Escape}");
  expect(screen.getByRole("row", { name: /Effective work instruction/ }).textContent).toContain("Effective");
  expect(screen.getByRole("row", { name: /Already voided work instruction/ }).textContent).toContain("Void");
  for (const code of ["WI-862", "WI-863"]) {
    await openMenu(code);
    expect(screen.queryByRole("menuitem", { name: "Void document" })).toBeNull();
    await closeMenu();
  }
  await openMenu("WI-861");
  await user.click(screen.getByRole("menuitem", { name: "Void document" }));
  await screen.findByRole("dialog", { name: title });
  const dialog = () => within(screen.getByRole("dialog", { name: title }));
  const reason = () => dialog().getByRole("textbox", { name: /Mandatory Void Reason/ });
  const submit = () => dialog().getByRole("button", { name: "Confirm void record" });
  const expectPending = () => {
    expect(dialog().getByRole("button", { name: "Voiding Record..." })).toHaveProperty("disabled", true);
    expect(reason()).toHaveProperty("disabled", true);
    expect(dialog().getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("dialog", { name: "21 CFR Part 11 Electronic Signature" })).toBeNull();
    expect(reads).toHaveLength(0);
    const pendingRow = screen.getByRole("row", { name: /Unused work instruction/, hidden: true });
    expect(pendingRow.textContent).toContain("Draft");
    expect(within(pendingRow).queryByText("Void")).toBeNull();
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
    headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json", Authorization: "Bearer h.e30=.s", "If-Match": '"42"' },
    body: { reason: "1234567890" }
  };
  await user.click(submit());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes).toStrictEqual([expected]);
  expectPending();
  vi.useFakeTimers();
  try {
    await act(async () => pending[0](409, refusal));
    expect(dialog().getByText(refusal, { exact: false }).closest('[role="alert"]')?.textContent).toContain(refusal);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  } finally {
    vi.useRealTimers();
  }
  expect(dialog().getByText(refusal, { exact: false }).closest('[role="alert"]')?.textContent).toContain(refusal);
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
  expect(within(row).getByText("Void").textContent).toBe("Void");
  await openMenu("WI-861");
  expect(screen.queryByRole("menuitem", { name: "Void document" })).toBeNull();
  await closeMenu();
  expect(screen.getByLabelText("Current page").textContent).toBe("/document-control/library");
  expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  expect(writes).toHaveLength(2);
});

it("hides the library void entry from a System Administrator", async () => {
  const { user, writes, reads } = openLibrary("SystemAdministrator");
  await screen.findByRole("row", { name: /Unused work instruction/ });
  await user.click(screen.getByRole("button", { name: "Row actions for WI-861" }));
  expect(screen.queryByRole("menuitem", { name: "Void document" })).toBeNull();
  expect(writes).toEqual([]);
  expect(reads).toEqual([]);
});

it("says when the record cannot be reloaded after a conflict, and keeps Reload", async () => {
  const { user, pending } = openLibrary("SectionHead");
  await screen.findByRole("row", { name: /Unused work instruction/ });
  expect(screen.getByText("All: without void documents")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Row actions for WI-861" }));
  await user.click(screen.getByRole("menuitem", { name: "Void document" }));
  const dialog = () => within(screen.getByRole("dialog", { name: title }));
  await screen.findByRole("dialog", { name: title });
  await user.type(dialog().getByRole("textbox", { name: /Mandatory Void Reason/ }), "1234567890");
  await user.click(dialog().getByRole("button", { name: "Confirm void record" }));
  await waitFor(() => expect(pending).toHaveLength(1));
  await act(async () => pending[0](409, refusal));
  const inner = apiClient.defaults.adapter as (config: object) => Promise<AxiosResponse>;
  apiClient.defaults.adapter = (config) =>
    config.url === "/document-control/documents/861"
      ? Promise.reject(new AxiosError("Request refused", undefined, config, undefined, {
        config, status: 500, statusText: "500", headers: new AxiosHeaders(), data: { message: "The server failed." }
      }))
      : inner(config);
  await user.click(dialog().getByRole("button", { name: "Reload" }));
  expect(await dialog().findByText(/The record could not be reloaded: The server failed/)).toBeTruthy();
  expect(dialog().getByRole("button", { name: "Reload" })).toBeTruthy();
  expect(dialog().getByRole("textbox", { name: /Mandatory Void Reason/ })).toHaveProperty("value", "1234567890");
});
