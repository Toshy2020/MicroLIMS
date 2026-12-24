// Behaviour added when the customers page moved to the shared parts (W5-3.1d).
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { CustomersPage } from "./CustomersPage";

const originalAdapter = apiClient.defaults.adapter;
const acme = { id: 4, code: "ACME", name: "Acme Pharma", isActive: true };
let rows = [acme];
let failing: Record<string, string> = {};
let held: Promise<void> | undefined;

beforeEach(() => {
  rows = [acme];
  failing = {};
  held = undefined;
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    if (config.method !== "get") await held;
    const at = `${config.method} ${config.url}`;
    if (at in failing) {
      throw new AxiosError("failed", "ERR_BAD_RESPONSE", config, undefined,
        { data: { message: failing[at] }, status: 500, statusText: "Error", headers: {}, config });
    }
    return { data: { data: config.method === "get" ? rows : {} }, status: 200, statusText: "OK", headers: {}, config };
  };
});

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

const mount = () => render(<MemoryRouter><PinnedLightTheme><CustomersPage /></PinnedLightTheme></MemoryRouter>);
const dialogNamed = (name: string) => screen.findByRole("dialog", { name });
const gone = (name: string) => waitFor(() => expect(screen.queryByRole("dialog", { name })).toBeNull());
const asking = () => screen.queryByRole("alertdialog");
const field = (dialog: HTMLElement, name: RegExp) => within(dialog).getByRole<HTMLInputElement>("textbox", { name });
const rowButton = async (action: RegExp) =>
  within(await screen.findByRole("row", { name: /ACME/ })).getByRole("button", { name: action });

describe("typed entries are asked about before closing", () => {
  it.each([
    ["Create customer", async () => screen.getByRole("button", { name: "Create customer" }), /^Code/],
    ["Edit customer", () => rowButton(/^Edit/), /^Name/],
  ] as const)("%s", async (title, opener, typedInto) => {
    const user = userEvent.setup();
    mount();
    await screen.findByText("ACME");

    await user.click(await opener());
    await user.click(within(await dialogNamed(title)).getByRole("button", { name: "Cancel" }));
    await gone(title);
    expect(asking()).toBeNull();

    await user.click(await opener());
    const dialog = await dialogNamed(title);
    await user.type(field(dialog, typedInto), "x");
    const typed = field(dialog, typedInto).value;
    for (const close of [
      () => user.click(within(dialog).getByRole("button", { name: "Cancel" })),
      () => user.type(field(dialog, typedInto), "{Escape}"),
    ]) {
      await close();
      const question = await screen.findByRole("alertdialog", { name: "Discard entries?" });
      await user.click(within(question).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(asking()).toBeNull());
      expect(field(dialog, typedInto).value).toBe(typed);
    }

    await user.click(within(dialog).getByRole("button", { name: "Close dialog" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await gone(title);
  });
});

describe("saving", () => {
  it("keeps every entry and the message when the save is refused", async () => {
    const user = userEvent.setup();
    const toastError = vi.spyOn(toast, "error");
    failing["post /customers"] = "Code already used.";
    mount();
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    const dialog = await dialogNamed("Create customer");
    await user.type(field(dialog, /^Code/), "acme");
    await user.type(field(dialog, /^Name/), "Again");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("Code already used.");
    expect(toastError).toHaveBeenCalledWith("Code already used.");
    expect(field(dialog, /^Code/).value).toBe("ACME");
    expect(field(dialog, /^Name/).value).toBe("Again");
  });

  it("does not close while the save is running", async () => {
    const user = userEvent.setup();
    let release = () => {};
    held = new Promise<void>(resolve => { release = resolve; });
    mount();
    await user.click(await rowButton(/^Edit/));
    const dialog = await dialogNamed("Edit customer");
    await user.type(field(dialog, /^Name/), " Two");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Edit customer" })).toBeTruthy();
    expect(asking()).toBeNull();
    release();
    await gone("Edit customer");
  });

  it("focuses Cancel on deactivation and closes it without asking", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await rowButton(/^Deactivate/));
    const dialog = within(await dialogNamed("Deactivate customer"));
    await waitFor(() => expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Cancel" })));
    await user.keyboard("{Enter}");
    await gone("Deactivate customer");
    expect(asking()).toBeNull();
  });
});

describe("page and table", () => {
  it("has one h1, a named table and row actions that name the customer", async () => {
    mount();
    expect(await screen.findByRole("table", { name: "Customers" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit: ACME" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deactivate: ACME" })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("offers no deactivation on an inactive customer", async () => {
    rows = [{ ...acme, isActive: false }];
    mount();
    expect(await screen.findByText("Inactive")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Deactivate/ })).toBeNull();
  });

  it("announces loading, then shows the empty state", async () => {
    rows = [];
    mount();
    expect(screen.getByRole("status").textContent).toBeTruthy();
    expect(await screen.findByText("No records found")).toBeTruthy();
  });

  it("shows a load failure with a Retry that loads again", async () => {
    const user = userEvent.setup();
    failing["get /customers"] = "Database is busy.";
    mount();
    expect((await screen.findByRole("alert")).textContent).toContain("Database is busy.");
    failing = {};
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("ACME")).toBeTruthy();
  });
});
