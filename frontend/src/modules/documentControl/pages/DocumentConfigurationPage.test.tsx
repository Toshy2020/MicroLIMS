import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "../../../i18n";
import { DocumentConfigurationPage } from "./DocumentConfigurationPage";
import { mount, restoreServer, server } from "./screenTestServer";

afterEach(async () => {
  cleanup();
  restoreServer();
  await i18n.changeLanguage("en");
});

const configuration = {
  "/document-control/config/types": () => [{ id: 1, version: 4, code: "SOP", name: "Procedure", defaultReviewCycleMonths: 24, isActive: true, requiresQaApprover: false }],
  "/document-control/config/numbering": () => ({ prefix: "DOC-", numberFormat: "0000000", isEnabled: true, sampleNextId: "DOC-0000032", modifiedByUserName: "Admin TEST", modifiedAt: "2026-02-04T09:00:00Z" }),
  "/document-control/config/settings": () => [
    { id: 1, settingKey: "DocumentControl.ControlledCopy.DownloadPermitted", settingValue: "true", modifiedAt: "2026-02-04T09:00:00Z" },
    { id: 2, settingKey: "DocumentControl.ControlledCopy.PrintPermitted", settingValue: "true", modifiedAt: "2026-02-04T09:00:00Z" }
  ]
};
const CONFIG = ["Documents.ConfigManage"];

const TYPES = "/document-control/config/types";

describe("DocumentConfigurationPage access", () => {
  // The screen follows the Documents.ConfigManage permission the server checks, not the role name.
  it("is denied without Documents.ConfigManage, and asks the server nothing", () => {
    const api = server(configuration);
    mount(<DocumentConfigurationPage />, "/", ["Users.Manage"]);
    expect(screen.getByText(/Access Denied/)).toBeTruthy();
    expect(api.reads.filter((r) => r.url.startsWith("/document-control/config"))).toEqual([]);
  });

  // One editor for the organisation: Administration > Organization (reasons, deactivation checks, memberships).
  it("sends departments and sections to Administration > Organization instead of editing them twice", async () => {
    server(configuration);
    mount(<DocumentConfigurationPage />, "/", CONFIG);
    await screen.findByRole("table");
    expect(screen.getByRole("link", { name: "Open Organization" }).getAttribute("href")).toBe("/admin/organization");
    expect(screen.queryByRole("button", { name: /add department/i })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Departments/ })).toBeNull();
  });
});

describe("document control configuration", () => {
  it("saves a new document type with the QA approver switch on", async () => {
    const api = server(configuration);
    const { user } = mount(<DocumentConfigurationPage />, "/", CONFIG);
    await user.click(await screen.findByRole("button", { name: "Add document type" }));
    const window = await screen.findByRole("dialog");
    await user.type(within(window).getByLabelText(/Type Code/), "WI");
    await user.type(within(window).getByLabelText(/Type Name/), "Work instruction");
    expect(within(window).getByText("When on, a revision of this type can only be approved by a Quality Assurance user.")).toBeTruthy();
    await user.click(within(window).getByRole("switch", { name: /Requires a Quality Assurance approver/i }));
    await user.click(within(window).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.writes[0]).toMatchObject({
      method: "post", url: TYPES,
      body: { code: "WI", name: "Work instruction", defaultReviewCycleMonths: 24, requiresQaApprover: true }
    }));
  });

  it("lists whether a document type requires a QA approver", async () => {
    server({
      ...configuration,
      [TYPES]: () => [
        { id: 1, version: 1, code: "SOP", name: "Procedure", defaultReviewCycleMonths: 24, isActive: true, requiresQaApprover: true },
        { id: 2, version: 1, code: "FRM", name: "Blank Form", defaultReviewCycleMonths: 12, isActive: true, requiresQaApprover: false }
      ]
    });
    mount(<DocumentConfigurationPage />, "/", CONFIG);
    expect(await screen.findByText("SOP")).toBeTruthy();
    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.getByText("Not required")).toBeTruthy();
  });

  it("sends the version of the type, and a changed record keeps the typed name and offers reload", async () => {
    const api = server(configuration);
    api.state.write = { status: 409, message: "Saved by another user." };
    const { user } = mount(<DocumentConfigurationPage />, "/", CONFIG);

    await user.click(await screen.findByRole("button", { name: "Edit document type SOP" }));
    const window = await screen.findByRole("dialog");
    await user.clear(within(window).getByLabelText(/Type Name/));
    await user.type(within(window).getByLabelText(/Type Name/), "Operating procedure");
    await user.click(within(window).getByRole("button", { name: "Save" }));

    expect(await within(window).findByRole("button", { name: "Reload" })).toBeTruthy();
    expect(api.writes[0]).toMatchObject({ url: "/document-control/config/types/1", ifMatch: '"4"' });
    expect((within(window).getByLabelText(/Type Name/) as HTMLInputElement).value).toBe("Operating procedure");
  });

  it("asks before leaving with an unsaved numbering change", async () => {
    server(configuration);
    const { user, router } = mount(<DocumentConfigurationPage />, "/?tab=numbering", CONFIG);
    await user.type(await screen.findByLabelText(/Prefix/), "X");
    await user.click(screen.getByRole("link", { name: "Open Organization" }));
    expect(await screen.findByText("Discard unsaved changes?")).toBeTruthy();
    expect(router.state.location.pathname).toBe("/");
  });

  it("says which settings nothing uses yet", async () => {
    server(configuration);
    mount(<DocumentConfigurationPage />, "/?tab=settings", CONFIG);
    const rows = within(await screen.findByRole("table")).getAllByRole("row");
    expect(within(rows[1]).getByText("Used")).toBeTruthy();
    expect(within(rows[2]).getByText("Not used yet")).toBeTruthy();
  });

  it("renders headings and tabs in Arabic when Arabic is active", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["documentControl"]);
    server(configuration);
    mount(<DocumentConfigurationPage />, "/", CONFIG);
    expect(await screen.findByText("إعدادات ضبط المستندات")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /أنواع المستندات/ })).toBeTruthy();
  });
});
