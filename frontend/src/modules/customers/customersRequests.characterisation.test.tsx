// Characterisation of every request the customers page sends (list, paging, create, edit, deactivate),
// captured at the apiClient adapter. Written and green on the page before W5-3.1d.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InternalAxiosRequestConfig } from "axios";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { CustomersPage } from "./CustomersPage";

const originalAdapter = apiClient.defaults.adapter;
const log: Record<string, unknown>[] = [];
let rows: { id: number; code: string; name: string; isActive: boolean; version?: number }[] = [];

beforeEach(() => {
  log.length = 0;
  rows = [{ id: 4, code: "ACME", name: "Acme Pharma", isActive: true, version: 7 }];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const sent: Record<string, unknown> = { method: config.method, url: config.url };
    if (config.params !== undefined) sent.params = config.params;
    // The raw text, so that the order of the body's keys is pinned too.
    if (config.data !== undefined) sent.body = String(config.data);
    for (const header of ["If-Match", "X-Change-Reason", "X-Change-Control"]) {
      if (config.headers[header]) sent[header] = String(config.headers[header]);
    }
    log.push(sent);
    return { data: { data: config.method === "get" ? rows : {} }, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
});

const mount = () => render(<MemoryRouter><PinnedLightTheme><CustomersPage /></PinnedLightTheme></MemoryRouter>);
const list = (afterId: number) => ({ method: "get", url: "/customers", params: { afterId, pageSize: 25 } });
const rowButton = async (action: RegExp) =>
  within(await screen.findByRole("row", { name: /ACME/ })).getByRole("button", { name: action });

describe("customers page requests", () => {
  it("lists and pages by cursor", async () => {
    const user = userEvent.setup();
    rows = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, code: `C${i + 1}`, name: `Customer ${i + 1}`, isActive: i > 0 }));
    mount();
    await screen.findByText("C25");
    expect(screen.getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Code", "Name", "Status", "Actions"]);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Previous page" }).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(log).toHaveLength(2));
    await screen.findByText("C25");
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(log).toHaveLength(3));
    expect(log).toEqual([list(0), list(25), list(0)]);
  });

  it("creates, trimmed and upper-cased, then reloads", async () => {
    const user = userEvent.setup();
    mount();
    await screen.findByText("ACME");
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Create customer" }));
    await user.type(dialog.getByRole("textbox", { name: /^Code/ }), "beta");
    await user.type(dialog.getByRole("textbox", { name: /^Name/ }), " Beta Labs ");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(log).toHaveLength(3));
    expect(log).toEqual([
      list(0),
      { method: "post", url: "/customers", body: '{"code":"BETA","name":"Beta Labs","isActive":true}' },
      list(0),
    ]);
  });

  it("edits, then reloads", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await rowButton(/^Edit/));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit customer: ACME" }));
    const name = dialog.getByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "Acme Two");
    await user.type(dialog.getByRole("textbox", { name: /^Reason/ }), " Renamed ");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(log).toHaveLength(3));
    expect(log).toEqual([
      list(0),
      { method: "put", url: "/customers/4", body: '{"code":"ACME","name":"Acme Two","isActive":true,"reason":"Renamed"}', "If-Match": '"7"' },
      list(0),
    ]);
  });

  it("deactivates, then reloads", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await rowButton(/^Deactivate/));
    const dialog = within(await screen.findByRole("dialog", { name: "Deactivate customer: ACME" }));
    await user.type(dialog.getByRole("textbox", { name: /^Reason/ }), "Contract ended");
    await user.click(dialog.getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(log).toHaveLength(3));
    expect(log).toEqual([
      list(0),
      { method: "put", url: "/customers/4", body: '{"code":"ACME","name":"Acme Pharma","isActive":false,"reason":"Contract ended"}', "If-Match": '"7"' },
      list(0),
    ]);
  });

  it("reactivates, then reloads", async () => {
    const user = userEvent.setup();
    rows = [{ ...rows[0], isActive: false }];
    mount();
    await user.click(await rowButton(/^Reactivate/));
    const dialog = within(await screen.findByRole("dialog", { name: "Reactivate customer: ACME" }));
    await user.type(dialog.getByRole("textbox", { name: /^Reason/ }), "Contract renewed");
    await user.click(dialog.getByRole("button", { name: "Reactivate" }));
    await waitFor(() => expect(log).toHaveLength(3));
    expect(log).toEqual([
      list(0),
      { method: "put", url: "/customers/4", body: '{"code":"ACME","name":"Acme Pharma","isActive":true,"reason":"Contract renewed"}', "If-Match": '"7"' },
      list(0),
    ]);
  });
});
