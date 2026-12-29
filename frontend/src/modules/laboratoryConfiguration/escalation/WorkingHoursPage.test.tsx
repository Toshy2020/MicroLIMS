import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { i18n } from "../../../i18n";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { WorkingHoursPage } from "./WorkingHoursPage";
import {
  type WorkingHoursDto,
  workingHoursService
} from "./services/workingHoursService";

vi.mock("./services/workingHoursService", () => ({
  workingHoursService: {
    get: vi.fn(),
    update: vi.fn()
  }
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn()
  }
}));

function makeSchedule(over: Partial<WorkingHoursDto> = {}): WorkingHoursDto {
  return {
    version: 101,
    timeZoneId: "Africa/Cairo",
    timeZoneDisplayName: "(UTC+02:00) Cairo",
    isConfigured: true,
    days: [
      { dayOfWeek: "Sunday", isWorkingDay: true, startMinute: 8 * 60, endMinute: 16 * 60 },
      { dayOfWeek: "Monday", isWorkingDay: true, startMinute: 8 * 60, endMinute: 16 * 60 },
      { dayOfWeek: "Tuesday", isWorkingDay: true, startMinute: 8 * 60, endMinute: 16 * 60 },
      { dayOfWeek: "Wednesday", isWorkingDay: true, startMinute: 8 * 60, endMinute: 16 * 60 },
      { dayOfWeek: "Thursday", isWorkingDay: true, startMinute: 8 * 60, endMinute: 16 * 60 },
      { dayOfWeek: "Friday", isWorkingDay: false, startMinute: 0, endMinute: 0 },
      { dayOfWeek: "Saturday", isWorkingDay: false, startMinute: 0, endMinute: 0 }
    ],
    ...over
  };
}

function makeAxiosError(data: unknown, status = 400): AxiosError {
  return new AxiosError(
    "Request failed",
    "ERR_BAD_REQUEST",
    undefined,
    undefined,
    {
      data,
      status,
      statusText: "Bad Request",
      headers: {},
      config: { headers: new AxiosHeaders() }
    }
  );
}

function renderPage() {
  return render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={["/laboratory-configuration/working-hours"]}>
        <Routes>
          <Route path="/laboratory-configuration/working-hours" element={<WorkingHoursPage />} />
          <Route path="/monitoring-plan" element={<div>Monitoring Plan</div>} />
        </Routes>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("WorkingHoursPage", () => {
  it("renders seven rows with working-day switches, start/end times for open days, time zone, and non-working dates link", async () => {
    vi.mocked(workingHoursService.get).mockResolvedValue(makeSchedule());

    renderPage();

    const table = await screen.findByRole("table", { name: "Laboratory working hours" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(7);

    expect(screen.getByText(/Africa\/Cairo/)).toBeTruthy();
    expect(screen.getByText(/\(UTC\+02:00\) Cairo/)).toBeTruthy();

    const datesLink = screen.getByRole("link", { name: /non-working dates/i });
    expect(datesLink.getAttribute("href")).toBe("/monitoring-plan");

    const sundaySwitch = screen.getByRole("switch", { name: "Sunday working day" }) as HTMLInputElement;
    const fridaySwitch = screen.getByRole("switch", { name: "Friday working day" }) as HTMLInputElement;
    expect(sundaySwitch.checked).toBe(true);
    expect(fridaySwitch.checked).toBe(false);

    const sundayStart = screen.getByLabelText("Sunday start time") as HTMLInputElement;
    const sundayEnd = screen.getByLabelText("Sunday end time") as HTMLInputElement;
    expect(sundayStart.value).toBe("08:00");
    expect(sundayEnd.value).toBe("16:00");
    expect(sundayStart.disabled).toBe(false);
    expect(screen.queryByLabelText("Friday start time")).toBeNull();
  });

  it("shows loading state, toggles days, edits times, shows saving state, and saves all seven days with version", async () => {
    const user = userEvent.setup();

    let resolveGet!: (value: WorkingHoursDto) => void;
    vi.mocked(workingHoursService.get).mockImplementation(
      () => new Promise<WorkingHoursDto>((resolve) => { resolveGet = resolve; })
    );

    renderPage();
    expect(screen.getByRole("status")).toBeTruthy();

    resolveGet(makeSchedule({
      version: 0,
      isConfigured: false,
      days: makeSchedule().days.map((d) => ({ ...d, isWorkingDay: false, startMinute: 8 * 60, endMinute: 16 * 60 }))
    }));

    expect(await screen.findByText(/Working hours are not configured yet/i)).toBeTruthy();

    await user.click(screen.getByRole("switch", { name: "Sunday working day" }));
    expect(screen.getByText("Not saved yet")).toBeTruthy();

    const sundayStart = screen.getByLabelText("Sunday start time") as HTMLInputElement;
    const sundayEnd = screen.getByLabelText("Sunday end time") as HTMLInputElement;
    await user.clear(sundayStart);
    await user.type(sundayStart, "09:00");
    await user.clear(sundayEnd);
    await user.type(sundayEnd, "17:30");

    let resolveUpdate!: (value: WorkingHoursDto) => void;
    vi.mocked(workingHoursService.update).mockImplementation(
      () => new Promise<WorkingHoursDto>((resolve) => { resolveUpdate = resolve; })
    );

    await user.click(screen.getByRole("button", { name: /save working hours/i }));

    const savingBtn = screen.getByRole("button", { name: /saving/i }) as HTMLButtonElement;
    expect(savingBtn.disabled).toBe(true);

    expect(workingHoursService.update).toHaveBeenCalledTimes(1);
    const [submitted, version] = vi.mocked(workingHoursService.update).mock.calls[0];
    expect(version).toBe(0);
    expect(submitted).toHaveLength(7);
    expect(submitted[0]).toEqual({
      dayOfWeek: "Sunday",
      isWorkingDay: true,
      startMinute: 9 * 60,
      endMinute: 17 * 60 + 30
    });

    resolveUpdate(makeSchedule({ version: 202, isConfigured: true }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Working hours saved.");
    });
    expect(screen.queryByText(/Working hours are not configured yet/i)).toBeNull();
    expect(screen.queryByText("Not saved yet")).toBeNull();
  });

  it("handles 409 conflict, keeps modified days on Reload latest, and saves with the new version", async () => {
    const user = userEvent.setup();
    const initial = makeSchedule({ version: 101 });
    const latest = makeSchedule({
      version: 205,
      days: makeSchedule().days.map((d) =>
        d.dayOfWeek === "Monday" ? { ...d, endMinute: 17 * 60 } : d
      )
    });

    vi.mocked(workingHoursService.get)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(latest);
    vi.mocked(workingHoursService.update)
      .mockRejectedValueOnce(makeAxiosError({ message: "Conflict" }, 409))
      .mockResolvedValueOnce(latest);

    renderPage();
    await screen.findByRole("table", { name: "Laboratory working hours" });

    const sundayEnd = screen.getByLabelText("Sunday end time") as HTMLInputElement;
    await user.clear(sundayEnd);
    await user.type(sundayEnd, "18:00");
    await user.click(screen.getByRole("button", { name: /save working hours/i }));

    expect(await screen.findByText("Someone else changed the working hours while you were editing them.")).toBeTruthy();
    expect((screen.getByRole("button", { name: /save working hours/i }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Reload latest" }));

    await waitFor(() => {
      expect((screen.getByLabelText("Monday end time") as HTMLInputElement).value).toBe("17:00");
    });
    expect((screen.getByLabelText("Sunday end time") as HTMLInputElement).value).toBe("18:00");

    await user.click(screen.getByRole("button", { name: /save working hours/i }));
    await waitFor(() => {
      expect(workingHoursService.update).toHaveBeenLastCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ dayOfWeek: "Sunday", endMinute: 18 * 60 }),
          expect.objectContaining({ dayOfWeek: "Monday", endMinute: 17 * 60 })
        ]),
        205
      );
    });
  });

  it("merges one day field by field and names the value saved by someone else", async () => {
    const user = userEvent.setup();
    const sunday = (startMinute: number, endMinute: number) =>
      makeSchedule().days.map((d) => (d.dayOfWeek === "Sunday" ? { ...d, startMinute, endMinute } : d));
    vi.mocked(workingHoursService.get)
      .mockResolvedValueOnce(makeSchedule())
      .mockResolvedValueOnce(makeSchedule({ version: 102, days: sunday(7 * 60, 15 * 60) }));
    vi.mocked(workingHoursService.update)
      .mockRejectedValueOnce(makeAxiosError({ message: "Conflict" }, 409))
      .mockResolvedValueOnce(makeSchedule({ version: 103 }));
    renderPage();

    const end = await screen.findByLabelText("Sunday end time");
    await user.clear(end);
    await user.type(end, "17:00");
    await user.click(screen.getByRole("button", { name: /save working hours/i }));
    await user.click(await screen.findByRole("button", { name: "Reload latest" }));

    await waitFor(() => {
      expect((screen.getByLabelText("Sunday start time") as HTMLInputElement).value).toBe("07:00");
    });
    expect((screen.getByLabelText("Sunday end time") as HTMLInputElement).value).toBe("17:00");
    expect(screen.getAllByText(/Saved by someone else: 15:00/).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /save working hours/i }));
    await waitFor(() => {
      expect(workingHoursService.update).toHaveBeenLastCalledWith(
        expect.arrayContaining([expect.objectContaining({ dayOfWeek: "Sunday", startMinute: 7 * 60, endMinute: 17 * 60 })]),
        102
      );
    });
  });

  it.each([
    {
      name: "a time changed on the day you closed",
      theirs: { endMinute: 18 * 60 },
      mine: async (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("switch", { name: "Sunday working day" })),
      note: /Sunday End.* Saved by someone else: 18:00/
    },
    {
      name: "a day closed while you changed its time",
      theirs: { isWorkingDay: false },
      mine: async (user: ReturnType<typeof userEvent.setup>) => {
        await user.clear(screen.getByLabelText("Sunday end time"));
        await user.type(screen.getByLabelText("Sunday end time"), "17:00");
      },
      note: /Sunday Working day.* Saved by someone else: Closed/
    }
  ])("names $name after Reload latest", async ({ theirs, mine, note }) => {
    const user = userEvent.setup();
    vi.mocked(workingHoursService.get)
      .mockResolvedValueOnce(makeSchedule())
      .mockResolvedValueOnce(
        makeSchedule({
          version: 102,
          days: makeSchedule().days.map((d) => (d.dayOfWeek === "Sunday" ? { ...d, ...theirs } : d))
        })
      );
    vi.mocked(workingHoursService.update).mockRejectedValueOnce(makeAxiosError({ message: "Conflict" }, 409));
    renderPage();
    await screen.findByRole("table", { name: "Laboratory working hours" });
    await mine(user);
    await user.click(screen.getByRole("button", { name: /save working hours/i }));
    await user.click(await screen.findByRole("button", { name: "Reload latest" }));

    expect(await screen.findByText(note)).toBeTruthy();
    expect(screen.queryByLabelText("Sunday end time")).toBeNull();
  });

  it("keeps a failed reload on the page, and Discard asks before putting the saved hours back", async () => {
    const user = userEvent.setup();
    vi.mocked(workingHoursService.get)
      .mockResolvedValueOnce(makeSchedule())
      .mockRejectedValueOnce(makeAxiosError({ message: "Hours unavailable" }, 500));
    vi.mocked(workingHoursService.update).mockRejectedValueOnce(makeAxiosError({ message: "Conflict" }, 409));
    renderPage();
    const end = (await screen.findByLabelText("Sunday end time")) as HTMLInputElement;
    await user.clear(end);
    await user.type(end, "17:00");
    await user.click(screen.getByRole("button", { name: /save working hours/i }));
    await user.click(await screen.findByRole("button", { name: "Reload latest" }));
    expect(await screen.findByText("Hours unavailable")).toBeTruthy();
    expect(end.value).toBe("17:00");

    await user.click(screen.getByRole("button", { name: "Discard" }));
    const question = await screen.findByRole("alertdialog");
    expect(end.value).toBe("17:00");
    await user.click(within(question).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect((screen.getByLabelText("Sunday end time") as HTMLInputElement).value).toBe("16:00"));
  });

  it("allows saving with no working days enabled", async () => {
    const user = userEvent.setup();
    const allClosed = makeSchedule({
      version: 5,
      isConfigured: false,
      days: makeSchedule().days.map((d) => ({ ...d, isWorkingDay: false, startMinute: 0, endMinute: 0 }))
    });
    vi.mocked(workingHoursService.get).mockResolvedValue(allClosed);
    vi.mocked(workingHoursService.update).mockResolvedValue(allClosed);

    renderPage();
    await screen.findByRole("table", { name: "Laboratory working hours" });

    await user.click(screen.getByRole("button", { name: /save working hours/i }));
    await waitFor(() => {
      expect(workingHoursService.update).toHaveBeenCalledWith(expect.any(Array), 5);
    });
  });

  it("displays inline server validation messages on the failing row and clears them on edit", async () => {
    const user = userEvent.setup();
    vi.mocked(workingHoursService.get).mockResolvedValue(makeSchedule());
    vi.mocked(workingHoursService.update).mockRejectedValue(
      makeAxiosError({
        success: false,
        message: "End time must be after start time.",
        fieldErrors: [
          { field: "endMinute", message: "End time must be after start time.", row: 2 }
        ]
      })
    );

    renderPage();
    await screen.findByRole("table", { name: "Laboratory working hours" });

    const tuesdayEnd = screen.getByLabelText("Tuesday end time") as HTMLInputElement;
    await user.clear(tuesdayEnd);
    await user.type(tuesdayEnd, "07:00");

    await user.click(screen.getByRole("button", { name: /save working hours/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("End time must be after start time.");
    expect(tuesdayEnd.getAttribute("aria-invalid")).toBe("true");
    expect(toast.error).toHaveBeenCalledWith("End time must be after start time.");

    const table = screen.getByRole("table", { name: "Laboratory working hours" });
    const tuesdayRow = within(table).getAllByRole("row")[3];
    expect(within(tuesdayRow).getByText("End time must be after start time.")).toBeTruthy();

    await user.clear(tuesdayEnd);
    await user.type(tuesdayEnd, "16:00");
    await waitFor(() => {
      expect(tuesdayEnd.getAttribute("aria-invalid")).toBe("false");
    });
  });

  it("shows load error alert and retries on failure", async () => {
    const user = userEvent.setup();
    vi.mocked(workingHoursService.get)
      .mockRejectedValueOnce(makeAxiosError({ message: "Database unavailable." }, 500))
      .mockResolvedValueOnce(makeSchedule());

    renderPage();

    expect(await screen.findByText("Database unavailable.")).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith("Database unavailable.");

    await user.click(screen.getByRole("button", { name: /retry/i }));

    expect(await screen.findByRole("table", { name: "Laboratory working hours" })).toBeTruthy();
  });

  it("shows the page heading and day names in Arabic when Arabic is active", async () => {
    vi.mocked(workingHoursService.get).mockResolvedValue(makeSchedule());
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["labConfig"]);
    try {
      renderPage();
      expect(await screen.findByText("الجدول الأسبوعي")).toBeTruthy();
      expect(screen.getByText("الأحد")).toBeTruthy();
      expect(screen.getByRole("button", { name: "حفظ ساعات العمل" })).toBeTruthy();
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
