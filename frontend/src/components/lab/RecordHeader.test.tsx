import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Alert, Button } from "@mui/material";
import { ThemeProvider } from "@mui/material/styles";
import { MemoryRouter } from "react-router-dom";
import { getTheme } from "../../theme";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { StatusBadge } from "../StatusBadge";
import { actionAvailabilityService } from "../../services/actionAvailabilityService";
import { useActionAvailability } from "../../hooks/useActionAvailability";
import { RecordHeader } from "./RecordHeader";
import { getBadgeTexts, getMetaPairText } from "./recordHeaderTestUtils";

// Service boundary mock only — real useActionAvailability and real GatedAction run.
vi.mock("../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn() }
}));

const getAvailability = vi.mocked(actionAvailabilityService.get);

function GatedHarness({
  kind,
  id,
  onApprove,
  onReject,
  onUngated
}: {
  kind: "sample" | "test-order";
  id: number;
  onApprove: () => void;
  onReject: () => void;
  onUngated: () => void;
}) {
  const availability = useActionAvailability(kind, id);
  return (
    <RecordHeader
      identifier="SMP-2026-00099"
      name="Amoxicillin 500mg"
      kind="Sample"
      headingLevel="h1"
      badges={[<StatusBadge key="s" status="Pending" />, <StatusBadge key="a" status="Approved" />]}
      meta={[
        { key: "section", label: "Section", value: "Microbiology" },
        { key: "owner", label: "Owner", value: "—" }
      ]}
      actions={[
        {
          key: "approve",
          element: <Button onClick={onApprove}>Approve</Button>,
          gate: { action: "sample.approve", availability }
        },
        {
          key: "reject",
          element: <Button onClick={onReject}>Reject</Button>,
          gate: { action: "sample.reject", availability }
        },
        {
          key: "export",
          element: <Button onClick={onUngated}>Export PDF</Button>
        }
      ]}
      historyAction={<Button>Audit History</Button>}
      signaturesAction={<Button>Signatures</Button>}
      banner={<Alert severity="warning">Record was changed.</Alert>}
    />
  );
}

describe("RecordHeader", () => {
  beforeEach(() => {
    getAvailability.mockReset();
  });

  afterEach(cleanup);

  it("renders h1, monospace LTR identifier, kind, name, badges in order, <dl> meta, entry points, and banner", () => {
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <RecordHeader
            identifier="DEV-2026-VERY-LONG-IDENTIFIER-0001"
            name="Incubator drift"
            kind="Deviation"
            headingLevel="h1"
            badges={[
              <StatusBadge key="t" status="Pending" label="First" />,
              <StatusBadge key="s" status="Approved" label="Second" />
            ]}
            meta={[
              { key: "section", label: "Section", value: "Microbiology" },
              { key: "owner", label: "Owner", value: "Not set" }
            ]}
            historyAction={<Button>History</Button>}
            signaturesAction={<Button>Signatures</Button>}
            banner={<Alert severity="info">Locked for review</Alert>}
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const heading = screen.getByRole("heading", { level: 1, name: "DEV-2026-VERY-LONG-IDENTIFIER-0001" });
    expect(heading.tagName).toBe("H1");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const bdi = heading.querySelector("bdi");
    expect(bdi).not.toBeNull();
    expect(bdi?.getAttribute("dir")).toBe("ltr");
    expect(screen.getByText("Deviation")).toBeTruthy();
    expect(screen.getByText("Incubator drift")).toBeTruthy();
    expect(getBadgeTexts(document.body)).toEqual(["First", "Second"]);
    expect(document.querySelectorAll("dl")).toHaveLength(1);
    expect(getMetaPairText(document.body, "Section")).toBe("Microbiology");
    expect(getMetaPairText(document.body, "Owner")).toBe("Not set");
    expect(screen.getByRole("button", { name: "History" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Signatures" })).toBeTruthy();
    expect(screen.getByText("Locked for review")).toBeTruthy();
  });

  it("renders h2 in drawers and span in dialog titles without creating an h1", () => {
    const { rerender } = render(
      <PinnedLightTheme>
        <RecordHeader identifier="WSQ-10" headingLevel="h2" />
      </PinnedLightTheme>
    );

    expect(screen.getByRole("heading", { level: 2, name: "WSQ-10" }).tagName).toBe("H2");
    expect(screen.queryAllByRole("heading", { level: 1 })).toHaveLength(0);

    rerender(
      <PinnedLightTheme>
        <RecordHeader identifier="DLG-10" headingLevel="span" />
      </PinnedLightTheme>
    );

    expect(screen.queryAllByRole("heading")).toHaveLength(0);
    const bdi = screen.getByText("DLG-10");
    expect(bdi.tagName).toBe("BDI");
    expect(bdi.parentElement?.tagName).toBe("SPAN");
  });

  it("wraps gated actions with real useActionAvailability: sends exact kind and ID, allows allowed & ungated actions", async () => {
    getAvailability.mockResolvedValue([
      { action: "sample.approve", allowed: true, reason: null },
      { action: "sample.reject", allowed: true, reason: null }
    ]);
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const onUngated = vi.fn();
    const user = userEvent.setup();

    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <GatedHarness kind="sample" id={99} onApprove={onApprove} onReject={onReject} onUngated={onUngated} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await waitFor(() =>
      expect(getAvailability).toHaveBeenCalledWith("sample", 99, undefined, expect.any(AbortSignal))
    );
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onReject).toHaveBeenCalledTimes(1);
    expect(onUngated).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Reasons are unavailable right now")).toBeNull();
  });

  it("keeps refused action focusable (aria-disabled, not disabled), shows visible reason, and blocks click", async () => {
    getAvailability.mockResolvedValue([
      {
        action: "sample.approve",
        allowed: false,
        reason: "You reviewed this sample, so you cannot approve it."
      },
      { action: "sample.reject", allowed: true, reason: null }
    ]);
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const user = userEvent.setup();

    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <GatedHarness kind="sample" id={99} onApprove={onApprove} onReject={onReject} onUngated={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const reason = await screen.findByText("You reviewed this sample, so you cannot approve it.");
    const approveBtn = screen.getByRole("button", { name: "Approve" });
    expect(approveBtn.getAttribute("aria-disabled")).toBe("true");
    expect((approveBtn as HTMLButtonElement).disabled).toBe(false);
    const describedBy = approveBtn.getAttribute("aria-describedby") ?? "";
    expect(describedBy.length).toBeGreaterThan(0);
    expect(document.getElementById(describedBy)?.contains(reason)).toBe(true);

    approveBtn.focus();
    expect(document.activeElement).toBe(approveBtn);
    await user.click(approveBtn);
    expect(onApprove).not.toHaveBeenCalled();

    // Non-refused sibling remains clickable.
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it("keeps buttons working while availability is still loading", async () => {
    getAvailability.mockReturnValue(new Promise(() => undefined));
    const onApprove = vi.fn();
    const user = userEvent.setup();

    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <GatedHarness kind="sample" id={99} onApprove={onApprove} onReject={vi.fn()} onUngated={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const approveBtn = screen.getByRole("button", { name: "Approve" });
    expect(approveBtn.getAttribute("aria-disabled")).toBeNull();
    expect((approveBtn as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText("Reasons are unavailable right now")).toBeNull();
    await user.click(approveBtn);
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it("keeps buttons working and displays 'Reasons are unavailable right now' ONCE per header when request fails", async () => {
    getAvailability.mockRejectedValue(new Error("network failure"));
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const user = userEvent.setup();

    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <GatedHarness kind="sample" id={99} onApprove={onApprove} onReject={onReject} onUngated={vi.fn()} />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const notices = await screen.findAllByText("Reasons are unavailable right now");
    expect(notices).toHaveLength(1);

    const approveBtn = screen.getByRole("button", { name: "Approve" });
    const rejectBtn = screen.getByRole("button", { name: "Reject" });
    expect(approveBtn.getAttribute("aria-disabled")).toBeNull();
    expect(rejectBtn.getAttribute("aria-disabled")).toBeNull();
    await user.click(approveBtn);
    await user.click(rejectBtn);
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it("shows the title in its own direction until the record has an identifier", () => {
    const view = (identifier: string) => (
      <PinnedLightTheme>
        <MemoryRouter>
          <RecordHeader identifier={identifier} title="محلول الفوسفات pH 6.8" headingLevel="h1" />
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const { rerender } = render(view(""));
    const heading = screen.getByRole("heading", { level: 1, name: "محلول الفوسفات pH 6.8" });
    expect(heading.querySelector('[dir="ltr"]')).toBeNull();

    rerender(view("SP-2026-0012"));
    expect(screen.getByRole("heading", { level: 1, name: "SP-2026-0012" }).querySelector('[dir="ltr"]')?.textContent).toBe("SP-2026-0012");
    expect(screen.queryByText("محلول الفوسفات pH 6.8")).toBeNull();
  });

  it("renders cleanly in dark and bench themes", () => {
    const darkTheme = getTheme("dark", false);
    const { rerender } = render(
      <ThemeProvider theme={darkTheme}>
        <MemoryRouter>
          <RecordHeader
            identifier="SMP-DARK-1"
            headingLevel="h1"
            actions={[{ key: "open", element: <Button>Open</Button> }]}
          />
        </MemoryRouter>
      </ThemeProvider>
    );
    expect(screen.getByRole("heading", { level: 1, name: "SMP-DARK-1" })).toBeTruthy();

    const benchTheme = getTheme("light", true);
    rerender(
      <ThemeProvider theme={benchTheme}>
        <MemoryRouter>
          <RecordHeader
            identifier="SMP-BENCH-1"
            headingLevel="h1"
            actions={[{ key: "open", element: <Button>Open</Button> }]}
          />
        </MemoryRouter>
      </ThemeProvider>
    );
    expect(screen.getByRole("heading", { level: 1, name: "SMP-BENCH-1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
  });
});
