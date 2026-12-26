import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../theme";
import { SentForSignatureAlert, SignatureRequestNotice } from "./SignatureRequestNotice";

afterEach(cleanup);

describe("SentForSignatureAlert", () => {
  it("renders both the View request link and a dismiss button when onClose is provided", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <SentForSignatureAlert requestId={44} requiredSigner="Qa" onClose={onClose} />
        </MemoryRouter>
      </ThemeProvider>
    );

    expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/44");
    // Its own name: the windows that show this banner have a Close button too.
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    const close = screen.getByRole("button", { name: "Dismiss message" });
    await user.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("SignatureRequestNotice", () => {
  it("renders real waitingRequests details with change kind, requester, UTC time, and link", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <SignatureRequestNotice
            requests={[
              {
                requestId: 77,
                kind: "SampleVoid",
                requestedByUserId: 9,
                requestedBy: "Alice Head",
                requestedAtUtc: "2026-12-26T10:00:00Z",
                entityType: "Sample",
                entityId: 12
              }
            ]}
          />
        </MemoryRouter>
      </ThemeProvider>
    );

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Void sample");
    expect(status.textContent).toContain("Alice Head");
    expect(status.textContent).toContain("26 Dec 2026, 10:00 UTC");
    expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/77");
  });
});
