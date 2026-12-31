import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "../../../i18n";
import { ReassignmentsButton } from "../components/ReassignmentsButton";
import { ReassignmentsPage } from "./ReassignmentsPage";
import { mount, restoreServer, server } from "./screenTestServer";

afterEach(async () => {
  cleanup();
  restoreServer();
  await i18n.changeLanguage("en");
});

const item = (over: Record<string, unknown> = {}) => ({
  itemType: "ReviewTask", itemId: 1, departmentId: 1, departmentName: "Quality Control", documentMasterId: 10,
  documentCode: "SOP-001", documentTitle: "Cleaning of incubators", revisionNumber: "02",
  roleNeeded: "Technical reviewer", requiredPermission: "Documents.Review",
  holderLabel: "Inactive user", holderName: "Ivan Inactive",
  inactiveSince: new Date(Date.now() - 10 * 86_400_000).toISOString(), isOverdue: false, ...over
});

const queue = (items: ReturnType<typeof item>[]) => ({
  items, total: items.length, overdue: items.filter((i) => i.isOverdue).length, escalationDays: 7
});

const QUEUE = "/document-control/reassignments";
const CANDIDATES = "/document-control/reassignments/candidates";
const two = () => queue([
  item({ isOverdue: true }),
  item({ itemType: "Custodian", itemId: 10, documentCode: "SOP-002", documentTitle: "Gowning", revisionNumber: null, roleNeeded: "Custodian", requiredPermission: "Documents.DraftEdit", departmentId: 2, departmentName: "Production" })
]);
const rita = () => [{ userId: 7, fullName: "Rita Reviewer", jobTitle: "QA", roleName: "Reviewer" }];
const page = (gets = {}) => server({ [QUEUE]: two, [CANDIDATES]: rita, ...gets });
const first = "Reassign: SOP-001, Technical reviewer";

describe("ReassignmentsPage", () => {
  it("lists the queue, showing the holder as an inactive user with the name for the person handing over", async () => {
    page();
    mount(<ReassignmentsPage />);
    const table = await screen.findByRole("table", { name: /needing reassignment/i });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3); // header + 2
    expect(within(rows[1]).getByRole("link", { name: "SOP-001" }).getAttribute("href")).toBe("/document-control/documents/10");
    expect(within(rows[1]).getByText("Technical reviewer")).toBeTruthy();
    expect(within(rows[1]).getByText("Inactive user")).toBeTruthy();
    expect(within(rows[1]).getByText("Ivan Inactive")).toBeTruthy();
    expect(within(rows[1]).getByText("! 10 days · Overdue")).toBeTruthy();
    expect(within(rows[2]).queryByText(/Overdue/)).toBeNull();
    expect(screen.getByText(/2 item\(s\) waiting, 1 overdue/)).toBeTruthy();
    expect(screen.getByText(/nothing is reassigned automatically/i)).toBeTruthy();
  });

  it("filters by department", async () => {
    page();
    const { user } = mount(<ReassignmentsPage />);
    await screen.findByRole("table");
    await user.click(screen.getByRole("combobox", { name: "Department" }));
    await user.click(await screen.findByRole("option", { name: "Production" }));
    expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2);
    expect(screen.getByText("SOP-002")).toBeTruthy();
    expect(screen.queryByText("SOP-001")).toBeNull();
  });

  it("says so when nothing needs reassignment", async () => {
    page({ [QUEUE]: () => queue([]) });
    mount(<ReassignmentsPage />);
    expect(await screen.findByText("Nothing is waiting for reassignment.")).toBeTruthy();
    expect(screen.getByText("No responsibilities need reassignment.")).toBeTruthy();
  });

  it("reassigns to an eligible user with a reason, then loads the queue again", async () => {
    const api = page();
    const { user } = mount(<ReassignmentsPage />);
    await user.click(await screen.findByRole("button", { name: first }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("must be an active member of Quality Control");
    const go = within(dialog).getByRole("button", { name: "Reassign" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);

    await user.click(await within(dialog).findByRole("combobox", { name: /new holder/i }));
    await user.click(await screen.findByRole("option", { name: /Rita Reviewer/ }));
    expect(go.disabled).toBe(true); // still no reason
    await user.type(within(dialog).getByLabelText(/^reason/i), "Ivan left the company");
    await user.click(go);

    await waitFor(() => expect(api.writes[0]?.body).toEqual({ itemType: "ReviewTask", itemId: 1, newUserId: 7, reason: "Ivan left the company" }));
    await waitFor(() => expect(api.reads.filter((r) => r.url === QUEUE)).toHaveLength(2));
  });

  it("explains when nobody is eligible", async () => {
    page({ [CANDIDATES]: () => [] });
    const { user } = mount(<ReassignmentsPage />);
    await user.click(await screen.findByRole("button", { name: first }));
    expect(await screen.findByText(/nobody is eligible/i)).toBeTruthy();
  });

  it("shows the server's refusal and keeps what was typed", async () => {
    const api = page();
    api.state.write = { status: 400, message: "User 'Rita' is not a member of the department." };
    const { user } = mount(<ReassignmentsPage />);
    await user.click(await screen.findByRole("button", { name: first }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("combobox", { name: /new holder/i }));
    await user.click(await screen.findByRole("option", { name: /Rita Reviewer/ }));
    await user.type(within(dialog).getByLabelText(/^reason/i), "Because");
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));
    expect(await within(dialog).findByText("User 'Rita' is not a member of the department.")).toBeTruthy();
    expect((within(dialog).getByLabelText(/^reason/i) as HTMLTextAreaElement).value).toBe("Because");
  });

  it("names who may take a periodic review and what saving does", async () => {
    server({
      "/document-control/reassignments": () => ({
        total: 1, overdue: 1, escalationDays: 14,
        items: [{
          itemType: "PeriodicReview", itemId: 3, departmentId: 1, departmentName: "Quality Control", documentMasterId: 8, documentCode: "SOP-022",
          documentTitle: "Autoclave", revisionNumber: "03", roleNeeded: "Periodic reviewer", requiredPermission: "Documents.PeriodicReview",
          holderLabel: "Inactive user", holderName: "Dina TEST", inactiveSince: null, isOverdue: true
        }]
      }),
      "/document-control/reassignments/candidates": () => [{ userId: 7, fullName: "Sara TEST", jobTitle: null, roleName: "Reviewer" }]
    });
    const { user } = mount(<ReassignmentsPage />);
    await user.click(await screen.findByRole("button", { name: "Reassign: SOP-022, Periodic reviewer" }));
    const window = await screen.findByRole("dialog");
    expect(window.textContent).toContain("Quality Control or of Quality Assurance");
    expect(within(window).getByText(/takes over this responsibility and is notified/)).toBeTruthy();
  });

  it("renders heading and empty message in Arabic when Arabic is active", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["documentControl"]);
    page({ [QUEUE]: () => queue([]) });
    mount(<ReassignmentsPage />);
    expect(await screen.findByText("يتطلب إعادة إسناد")).toBeTruthy();
    expect(screen.getByText("لا يوجد شيء بانتظار إعادة الإسناد.")).toBeTruthy();
  });
});

describe("ReassignmentsButton", () => {
  const COUNT = "/document-control/reassignments/count";

  it("shows the count to people who can act", async () => {
    const api = server({ [COUNT]: () => ({ total: 4, overdue: 1 }) });
    mount(<ReassignmentsButton />, "/", ["Documents.Reassign"]);
    expect(await screen.findByText("4")).toBeTruthy();
    expect(screen.getByRole("button", { name: /needs reassignment/i })).toBeTruthy();
    expect(api.reads.some((r) => r.url === COUNT)).toBe(true);
  });

  it("is absent, and asks nothing, for everyone else", () => {
    const api = server({});
    mount(<ReassignmentsButton />, "/", ["Documents.Register"]);
    expect(screen.queryByRole("button", { name: /needs reassignment/i })).toBeNull();
    expect(api.reads.filter((r) => r.url === COUNT)).toEqual([]);
  });
});
