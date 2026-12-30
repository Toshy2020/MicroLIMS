// Request fixtures of Master Testing Materials (material master and its
// category window). Written against the page before batch 5b.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { installAdapter, originalAdapter, renderAt, signInWith, writes } from "../requestFixtureSupport";
import { MasterTestingMaterialsPage } from "./MasterTestingMaterialsPage";

const ENTRY = {
  id: 1,
  version: 2,
  sectionId: 1,
  sectionCode: "FP",
  sectionName: "Finished Product",
  canEdit: true,
  hasStock: false,
  code: "RG-001",
  name: "Hydrochloric Acid",
  category: "Reagent",
  grade: "AR",
  source: "Merck",
  baseUnit: "Milliliter",
  isActive: true
};
const STOCKED = { ...ENTRY, id: 2, code: "RG-002", name: "Acetone", hasStock: true };
const SECTION = { sectionId: 1, sectionCode: "FP", sectionName: "Finished Product", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const CATEGORY = {
  id: 10,
  version: 1,
  name: "Filters",
  codePrefix: "FLT",
  defaultUnit: "Pack",
  coaRequired: true,
  expiryRequired: true,
  quantityTracked: true,
  approvalBeforeUse: false,
  labelRequired: false,
  isActive: true,
  sectionIds: [],
  hasEntries: false
};

const respond = (url: string, method: string) => {
  if (method === "get") {
    if (url === "/masterdata/material-masters") return [ENTRY, STOCKED];
    if (url === "/masterdata/material-categories") return [CATEGORY];
    if (url === "/org/sections" || url === "/org/my-sections") return [SECTION];
    if (url === "/signature-meanings") return { MasterDataChanged: "I change this code." };
    return [];
  }
  if (url === "/masterdata/material-masters/batch") return [ENTRY];
  return ENTRY;
};

beforeEach(() => signInWith([PERMISSIONS.MASTER_DATA_MANAGE]));
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

async function open(url = "/?tab=reagents") {
  const captured = installAdapter(respond);
  const user = userEvent.setup();
  renderAt(<MasterTestingMaterialsPage />, url);
  await screen.findByText("Hydrochloric Acid");
  return { captured, user };
}

const sent = async (captured: ReturnType<typeof installAdapter>) => {
  await waitFor(() => expect(writes(captured)).toHaveLength(1));
  return writes(captured)[0];
};

async function rowAction(user: ReturnType<typeof userEvent.setup>, id: number, action: string) {
  await user.click(screen.getByRole("button", { name: new RegExp(`(Row actions|Actions) for .*${id}`) }));
  await user.click(screen.getByRole("menuitem", { name: action }));
}

const EDIT_BODY = {
  code: "RG-001",
  name: "Hydrochloric Acid 37%",
  category: "Reagent",
  materialCategoryId: null,
  grade: "AR",
  source: "Merck",
  baseUnit: "Milliliter",
  sectionId: 1
};

describe("testing material request fixtures", () => {
  it("loads the master, the categories and the sections", async () => {
    const { captured } = await open();
    const get = (url: string) => captured.find((r) => r.method === "get" && r.url === url);
    expect(get("/masterdata/material-masters")?.params).toStrictEqual({});
    expect(get("/masterdata/material-categories")?.params).toStrictEqual({});
    expect(get("/org/my-sections")).toBeTruthy();
    expect(writes(captured)).toHaveLength(0);
  });

  it("the standards tab also reads the working standard catalogue", async () => {
    const captured = installAdapter(respond);
    renderAt(<MasterTestingMaterialsPage />, "/?tab=standards");
    await waitFor(() =>
      expect(captured.find((r) => r.url === "/masterdata/testing-materials")?.params).toStrictEqual({ group: "Standards" })
    );
    await waitFor(() => expect(captured.some((r) => r.url === "/masterdata/material-masters")).toBe(true));
  });

  it("saving an edit sends one PUT with the version", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByText("RG-001"));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: /^Name/ });
    await user.clear(name);
    await user.type(name, "Hydrochloric Acid 37%");
    await user.click(within(dialog).getByRole("button", { name: "Save Changes" }));
    const put = await sent(captured);
    expect(put).toMatchObject({ method: "put", url: "/masterdata/material-masters/1", params: undefined, ifMatch: '"2"' });
    expect(put.body).toMatchObject(EDIT_BODY);
    expect(Object.keys(put.body as object).sort()).toMatchSnapshot();
  });

  it("adding an entry sends one POST", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByRole("button", { name: "Add Entry" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /^Code/ }), "rg-010");
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Methanol");
    await user.click(within(dialog).getByRole("button", { name: "Create Entry" }));
    const post = await sent(captured);
    expect(post).toMatchObject({ method: "post", url: "/masterdata/material-masters", params: undefined, ifMatch: undefined });
    expect(post.body).toMatchSnapshot();
  });

  it("deactivating from the row asks first and sends the status request", async () => {
    const { captured, user } = await open();
    await rowAction(user, 1, "Deactivate");
    const confirm = await screen.findByRole("button", { name: "Deactivate" });
    expect(writes(captured)).toHaveLength(0);
    await user.click(confirm);
    expect(await sent(captured)).toStrictEqual({
      method: "put",
      url: "/masterdata/material-masters/1/active",
      params: { value: false },
      ifMatch: undefined,
      body: undefined
    });
  });

  it("a signed code change sends code, reason and password", async () => {
    const { captured, user } = await open();
    await rowAction(user, 2, "Change code");
    const dialog = await screen.findByRole("dialog");
    const code = within(dialog).getByRole("textbox", { name: /New Code/ });
    await user.type(code, "rg-099");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason/ }), "Typing error");
    await user.click(within(dialog).getByRole("button", { name: "Continue to sign" }));
    const signature = await screen.findByRole("dialog", { name: /Change material code/ });
    await within(signature).findByText("I change this code.");
    await user.type(within(signature).getByLabelText(/Password/), "pw-123");
    await user.click(within(signature).getByRole("button", { name: "Sign and change code" }));
    expect(await sent(captured)).toStrictEqual({
      method: "put",
      url: "/masterdata/material-masters/2/code",
      params: undefined,
      ifMatch: undefined,
      body: { code: "RG-099", reason: "Typing error", password: "pw-123" }
    });
  });

  it("pasted rows are saved in one batch", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByRole("button", { name: "Paste entries" }));
    await user.click(screen.getByLabelText("Paste material master rows"));
    await user.paste("RG-101\tReagent\tAcetic Acid\tMilliliter\tAR\tMerck\n");
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    await user.click(await screen.findByRole("button", { name: /^Save/ }));
    const post = await sent(captured);
    expect(post).toMatchObject({ method: "post", url: "/masterdata/material-masters/batch", params: undefined, ifMatch: undefined });
    expect(post.body).toMatchSnapshot();
  });
});
