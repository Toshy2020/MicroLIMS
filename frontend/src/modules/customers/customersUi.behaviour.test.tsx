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
const acme = { id: 4, code: "ACME", name: "Acme Pharma", isActive: true, version: 7 };
let rows = [acme];
let failing: Record<string, string> = {};
let held: Promise<void> | undefined;
let conflict = false;
let sentVersions: string[] = [];

beforeEach(() => {
  rows = [acme];
  failing = {};
  held = undefined;
  conflict = false;
  sentVersions = [];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    if (config.method !== "get") await held;
    const at = `${config.method} ${config.url}`;
    if (config.method === "put") sentVersions.push(String(config.headers["If-Match"]));
    if (conflict && config.method === "put") {
      // Someone else saved first: the list now holds their version.
      rows = [{ ...rows[0], name: "Acme Theirs", version: 9 }];
      throw new AxiosError("failed", "ERR_BAD_REQUEST", config, undefined,
        { data: { message: "This record was changed by someone else." }, status: 409, statusText: "Conflict", headers: {}, config });
    }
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
    ["Edit customer: ACME", () => rowButton(/^Edit/), /^Name/],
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
    const dialog = await dialogNamed("Edit customer: ACME");
    await user.type(field(dialog, /^Name/), " Two");
    await user.type(field(dialog, /^Reason/), "Renamed");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Edit customer: ACME" })).toBeTruthy();
    expect(asking()).toBeNull();
    release();
    await gone("Edit customer: ACME");
  });

  it("focuses Cancel on deactivation and closes it without asking", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await rowButton(/^Deactivate/));
    const dialog = within(await dialogNamed("Deactivate customer: ACME"));
    await waitFor(() => expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Cancel" })));
    await user.keyboard("{Enter}");
    await gone("Deactivate customer: ACME");
    expect(asking()).toBeNull();
  });
});

describe("reason for a change", () => {
  it("is not asked for on create", async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Create customer" }));
    const dialog = within(await dialogNamed("Create customer"));
    expect(dialog.queryByRole("textbox", { name: /^Reason/ })).toBeNull();
  });

  it.each([
    ["Edit customer: ACME", /^Edit/, "Save", true],
    ["Deactivate customer: ACME", /^Deactivate/, "Deactivate", true],
    ["Reactivate customer: ACME", /^Reactivate/, "Reactivate", false],
  ] as const)("is required by %s, limited to 1000, and asked about before closing", async (title, opener, action, isActive) => {
    const user = userEvent.setup();
    rows = [{ ...acme, isActive }];
    mount();
    await user.click(await rowButton(opener));
    const dialog = await dialogNamed(title);
    const submit = () => within(dialog).getByRole<HTMLButtonElement>("button", { name: action });
    const reason = field(dialog, /^Reason/);
    expect(reason.required).toBe(true);
    expect(reason.maxLength).toBe(1000);
    expect(submit().disabled).toBe(true);
    await user.type(reason, "   ");
    expect(submit().disabled).toBe(true);
    await user.type(reason, "why");
    expect(submit().disabled).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const question = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(asking()).toBeNull());
    expect(field(dialog, /^Reason/).value).toBe("   why");
    expect(sentVersions).toEqual([]);
  });
});

describe("a save refused because someone else saved first", () => {
  it.each([
    ["Edit customer: ACME", /^Edit/, "Save", true],
    ["Deactivate customer: ACME", /^Deactivate/, "Deactivate", true],
    ["Reactivate customer: ACME", /^Reactivate/, "Reactivate", false],
  ] as const)("%s keeps the dialog and entries, and reloads the list", async (title, opener, action, isActive) => {
    const user = userEvent.setup();
    rows = [{ ...acme, isActive }];
    conflict = true;
    mount();
    await user.click(await rowButton(opener));
    const dialog = await dialogNamed(title);
    await user.type(field(dialog, /^Reason/), "why");
    await user.click(within(dialog).getByRole("button", { name: action }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain("changed by someone else");
    expect(field(dialog, /^Reason/).value).toBe("why");
    expect(sentVersions).toEqual(['"7"']);
    // the list behind the dialog was reloaded
    expect(await screen.findByText("Acme Theirs")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();

    // closing and opening again takes the current version
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await gone(title);
    conflict = false;
    await user.click(await screen.findByRole("button", { name: new RegExp(`${opener.source}.*ACME`) }));
    const again = await dialogNamed(title);
    await user.type(field(again, /^Reason/), "why");
    await user.click(within(again).getByRole("button", { name: action }));
    await waitFor(() => expect(sentVersions).toEqual(['"7"', '"9"']));
  });
});

describe("page and table", () => {
  it("has one h1, a named table and row actions that name the customer", async () => {
    mount();
    expect(await screen.findByRole("table", { name: "Customers" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit: ACME" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deactivate: ACME" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Reactivate/ })).toBeNull();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("offers no deactivation on an inactive customer", async () => {
    rows = [{ ...acme, isActive: false }];
    mount();
    expect(await screen.findByText("Inactive")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Deactivate/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Reactivate: ACME" })).toBeTruthy();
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
