// Corrections of batch 5b on the testing materials register.
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { usePhoneWidth } from "../rawKeys.testSupport";
import { installAdapter, originalAdapter, Refusal, renderAt, signInWith } from "../requestFixtureSupport";
import { MaterialMasterPage } from "./MaterialMasterPage";
import type { MaterialMasterCategory, MaterialMasterEntry } from "./services/MaterialMasterService";

const entry = (over: Partial<MaterialMasterEntry> = {}): MaterialMasterEntry => ({
  id: 31, code: "RGT-002", version: 2, sectionId: 1, sectionName: "Microbiology", canEdit: true,
  name: "Sodium hydroxide", category: "Reagent", baseUnit: "Gram", isActive: true, ...over
});

function serve(row: MaterialMasterEntry, fresh: MaterialMasterEntry = row, categories: unknown = []) {
  installAdapter((url, method) => {
    if (method !== "get") return new Refusal(409, "changed");
    if (url === "/masterdata/material-masters") return [row];
    if (url.startsWith("/masterdata/material-masters/")) return fresh;
    if (url === "/masterdata/material-categories") return categories;
    return [];
  });
}

async function open(categories?: MaterialMasterCategory[]) {
  signInWith([PERMISSIONS.MASTER_DATA_MANAGE]);
  const user = userEvent.setup();
  renderAt(<MaterialMasterPage categories={categories} />);
  await screen.findByText(categories && !categories.includes("Reagent") ? "OTH-001" : "RGT-002");
  return user;
}

async function edit(user: ReturnType<typeof userEvent.setup>, code: string) {
  await user.click(screen.getByRole("button", { name: `Row actions for ${code}` }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
});

describe("corrections", () => {
  it("R8: a code locked by stock found on reload is explained as locked", async () => {
    serve(entry(), entry({ version: 3, hasStock: true }));
    const user = await open();
    await edit(user, "RGT-002");
    await user.type(screen.getByRole("textbox", { name: /^Name/ }), " x");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await user.click(await screen.findByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect((screen.getByRole("textbox", { name: /^Code/ }) as HTMLInputElement).disabled).toBe(true));
    expect(screen.getByText("This entry has stock; use Change code to change it.")).toBeTruthy();
  });

  it("R9: with the categories failed the window does not say there are none", async () => {
    serve(entry({ code: "OTH-001", category: "Other" }), undefined, new Refusal(500, "down"));
    const user = await open(["Other"]);
    await edit(user, "OTH-001");
    expect(screen.queryByText(/No active category is available/)).toBeNull();
  });

  it.each([
    [["Reagent", "Indicator"] as MaterialMasterCategory[], "RGT-002", false],
    [["Other"] as MaterialMasterCategory[], "OTH-001", true]
  ])("P7: the material category column of %s", async (categories, code, shown) => {
    serve(code === "RGT-002" ? entry() : entry({ code, category: "Other" }));
    await open(categories);
    expect(screen.queryByRole("columnheader", { name: "Material category" }) !== null).toBe(shown);
  });

  it("P3: on a phone the page actions are one column of equal width", async () => {
    const restore = usePhoneWidth();
    try {
      serve(entry());
      await open();
      const add = screen.getByRole("button", { name: "Add Entry" });
      const box = add.parentElement!;
      expect(box.contains(screen.getByRole("button", { name: "Paste entries" }))).toBe(true);
      const style = getComputedStyle(box);
      expect([style.flexDirection, style.width]).toEqual(["column", "100%"]);
    } finally {
      restore();
    }
  });
});
