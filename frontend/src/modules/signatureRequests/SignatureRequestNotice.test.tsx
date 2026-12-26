import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../theme";
import type { PendingSignatureRequest } from "../../services/signatureRequestService";
import { SentForSignatureAlert, SignatureRequestNotice } from "./SignatureRequestNotice";

afterEach(cleanup);

function wrap(ui: React.ReactElement) {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>{ui}</MemoryRouter>
    </ThemeProvider>
  );
}

describe("SignatureRequestNotice", () => {
  it("renders nothing when there are no waiting requests", () => {
    const { container } = wrap(<SignatureRequestNotice requests={[]} />);
    expect(container.textContent).toBe("");
  });

  it("renders who requested what, UTC time, who must sign, and a link to the exact request", () => {
    const waiting: PendingSignatureRequest[] = [
      {
        requestId: 88,
        kind: "SampleVoid",
        requestedByUserId: 10,
        requestedBy: "Alice Head",
        requestedAtUtc: "2026-12-26T10:15:00Z"
      },
      {
        requestId: 89,
        kind: "MonitoringWindowChange",
        requestedByUserId: 12,
        requestedBy: "Bob Planner",
        requestedAtUtc: "2026-12-26T11:20:00Z"
      }
    ];
    wrap(<SignatureRequestNotice requests={waiting} />);

    expect(screen.getByText(/Void sample requested by Alice Head/)).toBeTruthy();
    expect(screen.getByText(/waiting for QA/)).toBeTruthy();
    expect(screen.getByText(/Change monitoring window requested by Bob Planner/)).toBeTruthy();
    expect(screen.getByText(/waiting for a second approver/)).toBeTruthy();
    expect(screen.getAllByText(/UTC/).length).toBe(2);

    const links = screen.getAllByRole("link", { name: "View request" });
    expect(links[0].getAttribute("href")).toBe("/signature-requests/88");
    expect(links[1].getAttribute("href")).toBe("/signature-requests/89");
  });
});

describe("SentForSignatureAlert", () => {
  it("explains nothing has changed yet, shows delivery warning, and links to the request", () => {
    wrap(
      <SentForSignatureAlert
        requestId={91}
        requiredSigner="Qa"
        deliveryWarning="Message 5 was sending and may already have been delivered."
      />
    );

    expect(screen.getByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
    expect(screen.getByText(/Request #91 is waiting for QA\./)).toBeTruthy();
    expect(screen.getByText("Message 5 was sending and may already have been delivered.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/91");
  });
});
