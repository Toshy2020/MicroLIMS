import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeModeProvider } from "../../../theme/ThemeModeContext";
import { BenchModeProvider } from "../../../theme/BenchModeContext";
import { AuthProvider } from "../../../contexts/AuthContext";
import { apiClient } from "../../../services/apiClient";
import { ScheduleDialog } from "./ScheduleDialog";

vi.mock("../../../services/apiClient", async importOriginal => ({
  ...await importOriginal<typeof import("../../../services/apiClient")>(),
  apiClient: { get: vi.fn(), post: vi.fn(), delete: vi.fn() }
}));

const path = "/reports/saved/7/schedules";
const paused = { id: 8, version: 12, frequency: "Daily", localTime: "10:00:00", isActive: false, consecutiveFailures: 3 };
let schedules: (typeof paused)[];

beforeEach(() => {
  vi.resetAllMocks();
  schedules = [];
  localStorage.setItem("microlims_user_id", "6");
  vi.mocked(apiClient.get).mockImplementation(async url => ({ data: { data:
    url === "/working-hours" ? { timeZoneId: "Africa/Cairo" }
      : url === "/users/directory" ? [{ id: 10, fullName: "Alex Smith", username: "asmith" }]
      : url === "/org/my-sections" ? [{ sectionId: 21, sectionName: "Chemistry" }] : schedules
  } }));
});
afterEach(() => { cleanup(); localStorage.clear(); });

function openSchedule(canShare = false, reportName = "Monthly EM") {
  render(<BenchModeProvider><ThemeModeProvider><AuthProvider><MemoryRouter>
    <ScheduleDialog reportId={7} reportName={reportName} canShare={canShare} onClose={vi.fn()} />
  </MemoryRouter></AuthProvider></ThemeModeProvider></BenchModeProvider>);
}

type User = ReturnType<typeof userEvent.setup>;
async function choose(user: User, name: string, option: string) {
  await user.click(screen.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
}

it("creates a daily schedule for self in laboratory time without fetching other recipients", async () => {
  const user = userEvent.setup();
  openSchedule();
  const time = await screen.findByRole("textbox", { name: "Laboratory time (Africa/Cairo)" });
  expect(screen.queryByRole("combobox", { name: "Other users" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Laboratories" })).toBeNull();
  expect(apiClient.get).not.toHaveBeenCalledWith("/users/directory", expect.anything());
  await user.type(time, "1745");
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { data: {} } });
  await user.click(screen.getByRole("button", { name: "Create schedule" }));
  expect(apiClient.post).toHaveBeenCalledWith(path, {
    frequency: "Daily", weekday: null, dayOfMonth: null, localTime: "17:45:00", recipientUserIds: [6], recipientSectionIds: []
  });
});

it("supports weekly weekdays and additional recipients, preserving input on refusal", async () => {
  const user = userEvent.setup();
  vi.mocked(apiClient.post).mockRejectedValueOnce({ isAxiosError: true, response: { data: { message: "Recipient no longer active" } } });
  openSchedule(true);
  await choose(user, "Frequency", "Weekly");
  await choose(user, "Weekday", "Thursday");
  await user.type(await screen.findByRole("textbox", { name: "Laboratory time (Africa/Cairo)" }), "0930");
  await choose(user, "Other users", "Alex Smith (asmith)");
  await choose(user, "Laboratories", "Chemistry");
  await user.click(screen.getByRole("button", { name: "Create schedule" }));
  expect(apiClient.post).toHaveBeenCalledWith(path, {
    frequency: "Weekly", weekday: "Thursday", dayOfMonth: null, localTime: "09:30:00", recipientUserIds: [6, 10], recipientSectionIds: [21]
  });
  expect((await screen.findByRole("alert")).textContent).toBe("Recipient no longer active");
  expect(screen.getByRole("combobox", { name: "Weekday" }).textContent).toBe("Thursday");
  expect(screen.getByDisplayValue("09:30")).toBeTruthy();
  expect(screen.getByText("Alex Smith (asmith)")).toBeTruthy();
  expect(screen.getByText("Chemistry")).toBeTruthy();
});

it("limits monthly days to 1–28 and sends the chosen day", async () => {
  const user = userEvent.setup();
  openSchedule();
  await choose(user, "Frequency", "Monthly");
  const day = screen.getByRole("spinbutton", { name: "Day of month" });
  await user.clear(day);
  await user.type(day, "29");
  await user.type(await screen.findByRole("textbox", { name: "Laboratory time (Africa/Cairo)" }), "1200");
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Create schedule" });
  expect(save.disabled).toBe(true);
  await user.clear(day);
  await user.type(day, "28");
  await user.click(save);
  expect(apiClient.post).toHaveBeenCalledWith(path, expect.objectContaining({ frequency: "Monthly", weekday: null, dayOfMonth: 28 }));
});

it("shows paused state and failure count, resumes, then deletes the server-confirmed schedule", async () => {
  schedules = [paused];
  vi.mocked(apiClient.post).mockImplementation(async () => {
    schedules = [{ ...paused, version: 13, isActive: true, consecutiveFailures: 0 }];
    return { data: { data: schedules[0] } };
  });
  vi.mocked(apiClient.delete).mockImplementation(async () => { schedules = []; return { data: {} }; });
  const user = userEvent.setup();
  openSchedule();
  expect(await screen.findByRole("dialog", { name: "Schedules for Monthly EM" })).toBeTruthy();
  const pausedCell = await screen.findByRole("cell", { name: "Paused" });
  expect(pausedCell.querySelector('[data-status-tone="action"]')).toBeTruthy();
  expect(pausedCell.querySelector('[data-status-shape="waiting"]')).toBeTruthy();
  expect(screen.getByRole("cell", { name: "3" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Resume" }));
  expect(apiClient.post).toHaveBeenCalledWith(path + "/8/resume", undefined, { headers: { "If-Match": '"12"' } });
  expect(await screen.findByRole("cell", { name: "Active" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = screen.getByRole("alertdialog", { name: "Delete schedule?" });
  await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })));
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(apiClient.delete).toHaveBeenCalledWith(path + "/8", { headers: { "If-Match": '"13"' } });
  expect(await screen.findByText("No schedules for this report.")).toBeTruthy();
});

it("summarises a weekly schedule with its weekday in the list", async () => {
  schedules = [{ ...paused, frequency: "Weekly", weekday: "Thursday" } as typeof paused];
  openSchedule();
  expect(await screen.findByRole("cell", { name: "Weekly on Thursday" })).toBeTruthy();
});

it("keeps the paused schedule and shows a persistent error when the server refuses a stale resume", async () => {
  schedules = [paused];
  vi.mocked(apiClient.post).mockRejectedValue({
    isAxiosError: true, response: { status: 409, data: { message: "The schedule changed. Reload it." } }
  });
  const user = userEvent.setup();
  openSchedule();
  await user.click(await screen.findByRole("button", { name: "Resume" }));
  expect(apiClient.post).toHaveBeenCalledWith(path + "/8/resume", undefined, { headers: { "If-Match": '"12"' } });
  expect((await screen.findByRole("alert")).textContent).toBe("The schedule changed. Reload it.");
  expect(screen.getByRole("cell", { name: "Paused" })).toBeTruthy();
  expect(screen.queryByRole("cell", { name: "Active" })).toBeNull();
  expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
});
