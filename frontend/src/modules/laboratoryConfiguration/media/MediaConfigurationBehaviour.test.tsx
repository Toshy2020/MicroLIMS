// Batch 5b behaviour of the Culture Media tab.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { rawKeys } from "../rawKeys.testSupport";
import { installAdapter, originalAdapter, Refusal, renderAt, signInWith, writes } from "../requestFixtureSupport";
import { MediaConfigurationPage } from "./MediaConfigurationPage";

const PRODUCT = { id: 9, name: "Tryptic Soy Agar", code: "TSA", isActive: true, configurationCount: 0, batchCount: 0 };
const RETIRED = { ...PRODUCT, id: 10, name: "Old Broth", code: "OB", isActive: false };

function serve(products: () => unknown = () => [PRODUCT, RETIRED]) {
  return installAdapter((url, method) => {
    if (method !== "get") return PRODUCT;
    if (url === "/masterdata/media-products") return products();
    return [];
  });
}

async function open() {
  signInWith([PERMISSIONS.MASTER_DATA_MANAGE]);
  const user = userEvent.setup();
  renderAt(<MediaConfigurationPage embedded />);
  return user;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("MediaConfigurationPage", () => {
  it("keeps inactive products behind their own tab, with counts", async () => {
    serve();
    const user = await open();
    await screen.findByText("Tryptic Soy Agar");
    expect(screen.queryByText("Old Broth")).toBeNull();
    expect(screen.getByRole("group", { name: "Status" }).textContent).toBe("All2Active1Inactive1");
    await user.click(screen.getByRole("button", { name: /^Inactive/ }));
    expect(screen.getByText("Old Broth")).toBeTruthy();
  });

  it("a failed load is a failure with Retry, never 'no products'", async () => {
    let fail = true;
    serve(() => (fail ? new Refusal(500, "Database is down.") : [PRODUCT]));
    const user = await open();
    expect((await screen.findByRole("alert")).textContent).toContain("Database is down.");
    expect(screen.queryByText(/no media products/i)).toBeNull();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Tryptic Soy Agar");
  });

  it.each(["Deactivate media product Tryptic Soy Agar", "Delete media product Tryptic Soy Agar"])(
    "%s asks first; Cancel sends nothing",
    async (name) => {
      const captured = serve();
      const user = await open();
      await user.click(await screen.findByRole("button", { name }));
      const question = await screen.findByRole("alertdialog");
      await user.click(within(question).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(writes(captured)).toHaveLength(0);
    }
  );

  it("opens the change code window of a product", async () => {
    serve(() => [PRODUCT]);
    const user = await open();
    await user.click(await screen.findByText("Tryptic Soy Agar"));
    await user.click(await screen.findByRole("button", { name: /Change code/i }));
    await screen.findByRole("dialog", { name: /Tryptic Soy Agar/ });
  });

  it("a typed new product is not thrown away without asking, and no key reaches the screen", async () => {
    serve();
    const user = await open();
    await screen.findByText("Tryptic Soy Agar");
    await user.click(screen.getByRole("button", { name: "Add Media Product" }));
    await user.type(screen.getByRole("textbox", { name: /Product Name/ }), "Sabouraud");
    expect(rawKeys(["media", "register", "common"])).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("alertdialog", { name: /Discard/ });
    expect(screen.getByDisplayValue("Sabouraud")).toBeTruthy();
  });
});
