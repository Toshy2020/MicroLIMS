// Batch 5b behaviour of the testing materials register and its windows.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { rawKeys, usePhoneWidth } from "../rawKeys.testSupport";
import { installAdapter, originalAdapter, Refusal, renderAt, signInWith, writes, type Captured } from "../requestFixtureSupport";
import { MaterialMasterPage } from "./MaterialMasterPage";
import type { MaterialMasterEntry } from "./services/MaterialMasterService";

const entry = (over: Partial<MaterialMasterEntry> & { id: number; code: string }): MaterialMasterEntry => ({
  version: 2,
  sectionId: 1,
  sectionName: "Microbiology",
  canEdit: true,
  name: "Sodium hydroxide",
  category: "Reagent",
  baseUnit: "Gram",
  isActive: true,
  ...over
});
const ACTIVE = entry({ id: 31, code: "RGT-002" });
const RETIRED = entry({ id: 32, code: "RGT-001", name: "Old acid", isActive: false });
const NAMESPACES = ["materialMaster", "materialCategories", "register", "common"];

interface Server {
  entries?: () => unknown;
  categories?: () => unknown;
  write?: (request: Captured) => unknown;
}

function serve({ entries = () => [ACTIVE, RETIRED], categories = () => [], write = () => ({}) }: Server = {}) {
  return installAdapter((url, method, request) => {
    if (method !== "get") return write(request);
    if (url === "/masterdata/material-masters") return entries();
    if (url.startsWith("/masterdata/material-masters/")) return { ...ACTIVE, version: 3, name: "Sodium hydroxide 1 M" };
    if (url === "/masterdata/material-categories") return categories();
    return [];
  });
}

async function open() {
  signInWith([PERMISSIONS.MASTER_DATA_MANAGE]);
  const user = userEvent.setup();
  renderAt(<MaterialMasterPage />);
  return user;
}

async function choose(user: ReturnType<typeof userEvent.setup>, id: number, action: string) {
  await user.click(await screen.findByRole("button", { name: new RegExp(`actions for (RGT-00\\d|${id})`, "i") }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

const nameField = () => screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("register", () => {
  it("shows active entries first, inactive ones behind their own tab, with counts", async () => {
    serve();
    const user = await open();
    await screen.findByText("RGT-002");
    expect(screen.queryByText("RGT-001")).toBeNull();
    expect(screen.getByRole("group", { name: "Status" }).textContent).toBe("All2Active1Inactive1");
    expect(screen.getAllByRole("columnheader")[0].textContent).toBe("Status");

    await user.click(screen.getByRole("button", { name: /^Inactive/ }));
    expect(screen.getByText("RGT-001")).toBeTruthy();
    expect(screen.queryByText("RGT-002")).toBeNull();
  });

  it("a failed list of entries is a failure with Retry, never an empty register", async () => {
    let fail = true;
    serve({ entries: () => (fail ? new Refusal(500, "Database is down.") : [ACTIVE]) });
    const user = await open();
    expect((await screen.findByRole("alert")).textContent).toContain("Database is down.");
    expect(screen.queryByRole("table")).toBeNull();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("RGT-002");
  });

  it("failed material categories are named, with Retry", async () => {
    let fail = true;
    const captured = serve({ categories: () => (fail ? new Refusal(500, "no") : []) });
    const user = await open();
    await screen.findByText("RGT-002");
    expect((await screen.findByRole("alert")).textContent).toContain("material categories");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(captured.filter((r) => r.url === "/masterdata/material-categories")).toHaveLength(2);
  });
});

describe("one request per change", () => {
  it("saving the window sends one request and has no active or inactive field", async () => {
    const captured = serve();
    const user = await open();
    await choose(user, 31, "Edit");
    expect(within(await screen.findByRole("dialog")).queryByRole("checkbox")).toBeNull();
    await user.type(nameField(), " pellets");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes(captured)).toHaveLength(1);
    expect(writes(captured)[0]).toMatchObject({ method: "put", url: "/masterdata/material-masters/31", ifMatch: '"2"' });
  });

  it("switching off asks first, then sends one request", async () => {
    const captured = serve();
    const user = await open();
    await choose(user, 31, "Deactivate");
    expect(writes(captured)).toHaveLength(0);
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(writes(captured)).toHaveLength(1));
    expect(writes(captured)[0].url).toBe("/masterdata/material-masters/31/active");
  });

  it("after a refusal: reload keeps the typed field, shows the other person's value, and saves with the new version", async () => {
    let refuse = true;
    const captured = serve({ write: () => (refuse ? new Refusal(409, "changed") : {}) });
    const user = await open();
    await choose(user, 31, "Edit");
    await user.clear(nameField());
    await user.type(nameField(), "My name");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await screen.findByText(/changed by someone else/i);
    expect((screen.getByRole("button", { name: "Save Changes" }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Reload latest" }));
    await screen.findByText("Saved by another user: Sodium hydroxide 1 M");
    expect(nameField().value).toBe("My name");
    refuse = false;
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(writes(captured).map((r) => r.ifMatch)).toEqual(['"2"', '"3"']);
  });
});

describe("unsaved entries, labels, phone", () => {
  it("typed text is not thrown away without asking", async () => {
    const captured = serve();
    const user = await open();
    await screen.findByText("RGT-002");
    await user.click(screen.getByRole("button", { name: "Add Entry" }));
    await user.type(nameField(), "Ethanol");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const question = await screen.findByRole("alertdialog", { name: /Discard/ });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(nameField().value).toBe("Ethanol");
    expect(writes(captured)).toHaveLength(0);
  });

  it("no translation key reaches the page or its windows", async () => {
    serve();
    const user = await open();
    await screen.findByText("RGT-002");
    expect(rawKeys(NAMESPACES)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Add Entry" }));
    await screen.findByRole("dialog");
    expect(rawKeys(NAMESPACES)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Paste entries" }));
    expect(rawKeys(NAMESPACES)).toEqual([]);
  }, 20000);

  it("phone: status first on each card", async () => {
    const restore = usePhoneWidth();
    try {
      serve();
      await open();
      await screen.findByText("RGT-002");
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.getByRole("button", { name: "Filters" })).toBeTruthy();
      const text = document.body.textContent!;
      expect(text.lastIndexOf("Active", text.indexOf("RGT-002"))).toBeGreaterThan(-1);
    } finally {
      restore();
    }
  });
});
