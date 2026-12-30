// Request fixtures of the Culture Media tab (MediaConfigurationPage). Written
// against the page before batch 5b.
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { installAdapter, originalAdapter, renderAt, signInWith, writes } from "../requestFixtureSupport";
import { MediaConfigurationPage } from "./MediaConfigurationPage";

const PRODUCT = { id: 9, name: "Tryptic Soy Agar", code: "TSA", isActive: true, configurationCount: 1, batchCount: 0 };
const RETIRED = { ...PRODUCT, id: 10, name: "Old Broth", code: "OB", isActive: false, configurationCount: 0 };
const CONDITION = {
  id: 5,
  version: 1,
  mediaProductId: 9,
  incubationMinHours: 18,
  incubationMaxHours: 24,
  temperatureMin: 30,
  temperatureMax: 35,
  configurationCount: 0,
  stepMediaCount: 0
};
const CONFIGURATION = {
  id: 3,
  version: 1,
  mediaProductId: 9,
  evaluationType: "GrowthPromotion",
  incubationMinHours: 18,
  incubationMaxHours: 24,
  temperatureMin: 30,
  temperatureMax: 35,
  challenges: []
};

const respond = (url: string, method: string) => {
  if (method !== "get") return { ...PRODUCT, id: 11 };
  if (url === "/masterdata/media-products") return [PRODUCT, RETIRED];
  if (url === "/masterdata/media-incubation-conditions") return [CONDITION];
  if (url === "/masterdata/media-configurations") return [CONFIGURATION];
  return [];
};

beforeEach(() => signInWith([PERMISSIONS.MASTER_DATA_MANAGE]));
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

async function open() {
  const captured = installAdapter(respond);
  const user = userEvent.setup();
  renderAt(<MediaConfigurationPage embedded />);
  await screen.findByText("Tryptic Soy Agar");
  return { captured, user };
}

// Deleting and switching off ask first (switching off only from batch 5b on).
async function confirmIfAsked(user: ReturnType<typeof userEvent.setup>) {
  const dialog = screen.queryByRole("dialog") ?? screen.queryByRole("alertdialog");
  if (!dialog) return;
  const buttons = dialog.querySelectorAll("button");
  await user.click(buttons[buttons.length - 1]);
}

const sent = async (captured: ReturnType<typeof installAdapter>) => {
  await waitFor(() => expect(writes(captured)).toHaveLength(1));
  return writes(captured)[0];
};

const request = (method: string, url: string, params?: unknown, body?: unknown) => ({ method, url, params, ifMatch: undefined, body });

describe("media configuration request fixtures", () => {
  it("loads products, conditions, configurations, organisms and photo settings", async () => {
    const { captured } = await open();
    for (const url of [
      "/masterdata/media-configurations",
      "/masterdata/media-products",
      "/masterdata/media-incubation-conditions",
      "/masterdata/organisms"
    ]) {
      expect(captured.some((r) => r.method === "get" && r.url === url)).toBe(true);
    }
    expect(writes(captured)).toHaveLength(0);
  });

  it("delete product", async () => {
    const { captured, user } = await open();
    await user.click(screen.getAllByRole("button", { name: /Delete media product/ })[0]);
    await confirmIfAsked(user);
    expect(await sent(captured)).toStrictEqual(request("delete", "/masterdata/media-products/9"));
  });

  it("switch a product off", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByRole("button", { name: /Deactivate media product/ }));
    await confirmIfAsked(user);
    expect(await sent(captured)).toStrictEqual(request("put", "/masterdata/media-products/9/active", { value: false }));
  });

  it("switch a product on", async () => {
    const { captured, user } = await open();
    // Inactive products are behind their own status tab (batch 5b).
    await user.click(screen.getByRole("button", { name: /^Inactive/ }));
    await user.click(screen.getByRole("button", { name: /Activate media product/ }));
    expect(await sent(captured)).toStrictEqual(request("put", "/masterdata/media-products/10/active", { value: true }));
  });

  it("add a product", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByRole("button", { name: "Add Media Product" }));
    await user.type(screen.getByRole("textbox", { name: /Product Name/ }), "Sabouraud Agar");
    await user.type(screen.getByRole("textbox", { name: /Product Code/ }), "SDA");
    await user.click(screen.getByRole("button", { name: "Add Product" }));
    expect(await sent(captured)).toStrictEqual(request("post", "/masterdata/media-products", undefined, { name: "Sabouraud Agar", code: "SDA" }));
  });

  it("delete an incubation condition", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByText("Tryptic Soy Agar"));
    await user.click(await screen.findByRole("tab", { name: /Incubation Conditions/ }));
    await user.click(screen.getByRole("button", { name: /^Delete (incubation )?condition/i }));
    await confirmIfAsked(user);
    expect(await sent(captured)).toStrictEqual(request("delete", "/masterdata/media-incubation-conditions/5"));
  });

  it("delete a configuration", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByText("Tryptic Soy Agar"));
    await user.click(await screen.findByRole("tab", { name: /Configurations/ }));
    await user.click(screen.getByRole("button", { name: /^Delete configuration/ }));
    await confirmIfAsked(user);
    expect(await sent(captured)).toStrictEqual(request("delete", "/masterdata/media-configurations/3"));
  });
});
