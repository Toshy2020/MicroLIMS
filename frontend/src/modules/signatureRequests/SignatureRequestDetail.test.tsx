import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AxiosError, AxiosHeaders } from "axios";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import { renderInArabic, resetLanguage } from "../../i18n/testUtils";
import {
  signatureRequestService,
  type SignatureRequestDto
} from "../../services/signatureRequestService";
import { SignatureRequestDetail } from "./SignatureRequestDetail";

vi.mock("../../services/signatureRequestService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/signatureRequestService")>();
  return {
    ...actual,
    signatureRequestService: {
      list: vi.fn(),
      forRecord: vi.fn(),
      getById: vi.fn(),
      sign: vi.fn(),
      refuse: vi.fn(),
      withdraw: vi.fn()
    }
  };
});

function makeRequest(overrides: Partial<SignatureRequestDto> = {}): SignatureRequestDto {
  return {
    id: 42,
    version: 7,
    kind: "SampleVoid",
    status: "Waiting",
    entityType: "Sample",
    entityId: 100,
    sampleId: 100,
    sectionId: null,
    expectedVersion: 5,
    subjectSummary: "FP260001",
    reason: "Duplicate receipt",
    requiredPermission: "Erp.ApproveCorrection",
    requiredSigner: "Qa",
    requestedByUserId: 10,
    requestedByName: "Alice Head",
    requestedAtUtc: "2026-12-26T10:00:00Z",
    firstSignatureId: 99,
    decidedByUserId: null,
    decidedByName: null,
    decidedAtUtc: null,
    decisionReason: null,
    secondSignatureId: null,
    deliveryWarning: null,
    secondSignatureMeaning: "ErpCorrectionApproved",
    secondSignatureMeaningText: "I approve this change to the ERP-linked sample after its final decision.",
    firstSignature: {
      printedName: "Alice Head",
      roleName: "Section Head",
      signedAtUtc: "2026-12-26T10:00:00Z",
      meaning: "SampleVoidRequested",
      meaningText: "I request voiding this sample. It takes effect only after QA signs.",
      comment: "Duplicate receipt"
    },
    secondSignature: null,
    canSign: true,
    canRefuse: true,
    canWithdraw: false,
    changes: [
      { field: "sample", label: "Sample", oldValue: null, newValue: "FP260001", items: null },
      { field: "status", label: "Status", oldValue: "Approved", newValue: "Voided", items: null },
      { field: "testOrders", label: "Test orders", oldValue: null, newValue: "2", items: null }
    ],
    ...overrides
  };
}

function makeConflictError(message: string): AxiosError {
  return new AxiosError(
    message,
    "ERR_BAD_REQUEST",
    undefined,
    undefined,
    {
      status: 409,
      statusText: "Conflict",
      headers: {},
      config: { headers: new AxiosHeaders() },
      data: { message }
    }
  );
}

function renderDetail(
  request: SignatureRequestDto,
  props: Partial<{ onUpdated: (next: SignatureRequestDto) => void; onReload: () => void }> = {}
) {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <AuthProvider>
          <SignatureRequestDetail
            request={request}
            onUpdated={props.onUpdated ?? vi.fn()}
            onReload={props.onReload ?? vi.fn()}
          />
        </AuthProvider>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("SignatureRequestDetail", () => {
  beforeEach(() => {
    localStorage.setItem("microlims_username", "qa.user");
    localStorage.setItem("microlims_full_name", "QA Reviewer");
    localStorage.setItem("microlims_role", "Qa");
    vi.resetAllMocks();
  });

  afterEach(async () => {
    cleanup();
    localStorage.clear();
    await resetLanguage();
  });

  it("renders readable changes, first signature with UTC zone, and delivery warning", () => {
    renderDetail(
      makeRequest({
        deliveryWarning: "Message 12 was sending and may already have been delivered.",
        changes: [
          { field: "laboratory", label: "Laboratory", oldValue: null, newValue: "Microbiology", items: null },
          { field: "tests", label: "Tests to add", oldValue: null, newValue: null, items: ["TAMC", "TYMC"] }
        ]
      })
    );

    expect(screen.getByText("FP260001")).toBeTruthy();
    expect(screen.getByText("Microbiology")).toBeTruthy();
    expect(screen.getByText("TAMC")).toBeTruthy();
    expect(screen.getByText("TYMC")).toBeTruthy();
    expect(screen.getByText("Duplicate receipt")).toBeTruthy();
    expect(screen.getByText("I request voiding this sample. It takes effect only after QA signs.")).toBeTruthy();
    expect(screen.getAllByText(/UTC/).length).toBe(2);
    expect(screen.getByText("Message 12 was sending and may already have been delivered.")).toBeTruthy();
  });

  it("formats calendar dates in monitoring window changes and customer changes with no first signature", () => {
    const { rerender } = renderDetail(
      makeRequest({
        kind: "SampleCustomerChange",
        firstSignatureId: null,
        firstSignature: null,
        changes: [{ field: "customer", label: "Customer", oldValue: null, newValue: "Acme Pharma", items: null }]
      })
    );
    expect(screen.getByText("No first signature is required for this change.")).toBeTruthy();
    expect(screen.getByText(/No customer/)).toBeTruthy();
    expect(screen.getByText(/Acme Pharma/)).toBeTruthy();

    rerender(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <AuthProvider>
            <SignatureRequestDetail
              request={makeRequest({
                kind: "MonitoringWindowChange",
                requiredSigner: "MonitoringApprover",
                changes: [
                  { field: "windowEnd", label: "Window end", oldValue: "2026-10-29", newValue: "2026-11-02", items: null }
                ]
              })}
              onUpdated={vi.fn()}
              onReload={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>
    );
    expect(screen.getByText(/29 Oct 2026/)).toBeTruthy();
    expect(screen.getByText(/02 Nov 2026/)).toBeTruthy();
  });

  it("signs with server sentence, own password, and mandatory reason, keeping reason on error", async () => {
    const user = userEvent.setup();
    const signed = makeRequest({ status: "Signed", canSign: false, canRefuse: false });
    const onUpdated = vi.fn();
    vi.mocked(signatureRequestService.sign)
      .mockRejectedValueOnce(new Error("Invalid password"))
      .mockResolvedValueOnce(signed);

    renderDetail(makeRequest(), { onUpdated });
    await user.click(screen.getByRole("button", { name: "Sign and apply" }));

    const dialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Void sample$/ }));
    expect(dialog.getByText("I approve this change to the ERP-linked sample after its final decision.")).toBeTruthy();
    const fact = (label: string) => dialog.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(fact("Record")).toBe("FP260001");
    expect(fact("Request")).toBe("#42");
    expect(fact("Requested by")).toBe("Alice Head");
    expect(fact("Status")).toBe("Approved → Voided");
    expect(fact("Test orders")).toBe("2");
    expect(fact("Requester reason")).toBe("Duplicate receipt");
    expect(dialog.getByRole("button", { name: "Sign and apply" }).className).toContain("colorError");

    const reasonInput = dialog.getByRole("textbox", { name: /Reason for signing/ }) as HTMLTextAreaElement;
    const passwordInput = dialog.getByLabelText(/Password/) as HTMLInputElement;
    const submitBtn = dialog.getByRole("button", { name: "Sign and apply" }) as HTMLButtonElement;

    expect(submitBtn.disabled).toBe(true);
    await user.type(reasonInput, "Verified lot");
    expect(submitBtn.disabled).toBe(true);
    await user.type(passwordInput, "wrong-pw");
    await user.click(submitBtn);

    await waitFor(() => expect(dialog.getByText("Signature failed.")).toBeTruthy());
    expect(reasonInput.value).toBe("Verified lot");
    expect(passwordInput.value).toBe("");

    await user.type(passwordInput, "right-pw");
    await user.click(submitBtn);

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(signed));
    expect(signatureRequestService.sign).toHaveBeenNthCalledWith(2, 42, 7, "right-pw", "Verified lot");
  });

  it("offers Reload on 409 during sign", async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();
    vi.mocked(signatureRequestService.sign).mockRejectedValueOnce(makeConflictError("Record changed."));

    renderDetail(makeRequest(), { onReload });
    await user.click(screen.getByRole("button", { name: "Sign and apply" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Void sample$/ }));
    await user.type(dialog.getByRole("textbox", { name: /Reason for signing/ }), "Approved");
    await user.type(dialog.getByLabelText(/Password/), "pw");
    await user.click(dialog.getByRole("button", { name: "Sign and apply" }));

    const reloadBtn = await dialog.findByRole("button", { name: "Reload" });
    await user.click(reloadBtn);
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("refuses with mandatory reason only (no password field), focuses Cancel, and keeps text on error", async () => {
    const user = userEvent.setup();
    const refused = makeRequest({
      status: "Refused",
      canSign: false,
      canRefuse: false,
      decidedByName: "QA Reviewer",
      decidedAtUtc: "2026-12-26T11:00:00Z",
      decisionReason: "Wrong sample"
    });
    const onUpdated = vi.fn();
    vi.mocked(signatureRequestService.refuse)
      .mockRejectedValueOnce(makeConflictError("Changed"))
      .mockResolvedValueOnce(refused);

    renderDetail(makeRequest(), { onUpdated });
    await user.click(screen.getByRole("button", { name: "Refuse" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Refuse signature request" }));
    await waitFor(() => expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Cancel" })));
    expect(dialog.queryByLabelText(/Password/i)).toBeNull();

    const reasonInput = dialog.getByRole("textbox", { name: /Reason for refusal/ }) as HTMLTextAreaElement;
    const submitBtn = dialog.getByRole("button", { name: "Refuse request" }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    await user.type(reasonInput, "Wrong sample");
    await user.click(submitBtn);
    await waitFor(() => expect(dialog.getByText(/changed after you opened it/i)).toBeTruthy());
    expect(reasonInput.value).toBe("Wrong sample");

    await user.click(submitBtn);
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(refused));
    expect(signatureRequestService.refuse).toHaveBeenNthCalledWith(2, 42, 7, "Wrong sample");
  });

  it("lets the requester withdraw a waiting request with a reason only", async () => {
    const user = userEvent.setup();
    const withdrawn = makeRequest({ status: "Withdrawn", canWithdraw: false, decisionReason: "Not needed" });
    const onUpdated = vi.fn();
    vi.mocked(signatureRequestService.withdraw).mockResolvedValueOnce(withdrawn);

    renderDetail(makeRequest({ canSign: false, canRefuse: false, canWithdraw: true }), { onUpdated });
    expect(screen.queryByRole("button", { name: "Sign and apply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Refuse" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Withdraw request" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Withdraw signature request" }));
    await waitFor(() => expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Cancel" })));
    await user.type(dialog.getByRole("textbox", { name: /Reason for withdrawal/ }), "Not needed");
    await user.click(dialog.getByRole("button", { name: "Withdraw request" }));

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(withdrawn));
    expect(signatureRequestService.withdraw).toHaveBeenCalledWith(42, 7, "Not needed");
  });

  it("renders read-only state for Outdated and Signed requests with no action buttons", () => {
    const { rerender } = renderDetail(
      makeRequest({
        status: "Outdated",
        canSign: false,
        canRefuse: false,
        canWithdraw: false,
        decidedByName: "QA Reviewer",
        decidedAtUtc: "2026-12-26T11:30:00Z",
        decisionReason: "Sample changed."
      })
    );
    expect(screen.getByText(/Submit a new request/)).toBeTruthy();
    expect(screen.getByText("Sample changed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign and apply" })).toBeNull();

    rerender(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <AuthProvider>
            <SignatureRequestDetail
              request={makeRequest({
                status: "Signed",
                canSign: false,
                canRefuse: false,
                canWithdraw: false,
                decidedByName: "QA Reviewer",
                decidedAtUtc: "2026-12-26T12:00:00Z",
                decisionReason: "All checked",
                secondSignature: {
                  printedName: "QA Reviewer",
                  roleName: "QA",
                  signedAtUtc: "2026-12-26T12:00:00Z",
                  meaning: "ErpCorrectionApproved",
                  meaningText: "I approve this change to the ERP-linked sample after its final decision.",
                  comment: "All checked"
                }
              })}
              onUpdated={vi.fn()}
              onReload={vi.fn()}
            />
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>
    );
    expect(screen.getByText(/Signed and applied/)).toBeTruthy();
    expect(screen.getByText("All checked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw request" })).toBeNull();
  });

  it("keeps the recorded signature meaning sentence English and LTR in Arabic", async () => {
    const user = userEvent.setup();
    await renderInArabic(
      <MemoryRouter>
        <AuthProvider>
          <SignatureRequestDetail request={makeRequest()} onUpdated={vi.fn()} onReload={vi.fn()} />
        </AuthProvider>
      </MemoryRouter>,
      ["common", "signatureRequests"]
    );

    const firstMeaning = screen.getByText("I request voiding this sample. It takes effect only after QA signs.");
    expect(firstMeaning.getAttribute("lang")).toBe("en");
    expect(firstMeaning.getAttribute("dir")).toBe("ltr");

    await user.click(screen.getByRole("button", { name: /Sign and apply/ }));
    const dialog = within(await screen.findByRole("dialog"));
    const secondMeaning = dialog.getByText("I approve this change to the ERP-linked sample after its final decision.");
    expect(secondMeaning.getAttribute("lang")).toBe("en");
    expect(secondMeaning.getAttribute("dir")).toBe("ltr");
  });

  it("renders readable translated labels for every kind with no raw enum names", () => {
    const cases: Array<{
      kind: SignatureRequestDto["kind"];
      changes: SignatureRequestDto["changes"];
      expected: string[];
      forbidden: string[];
    }> = [
      {
        kind: "SampleVoid",
        changes: [{ field: "status", label: "Status", oldValue: "RetestRequested", newValue: "Voided", items: null }],
        expected: ["Retest Requested", "Voided"],
        forbidden: ["RetestRequested"]
      },
      {
        kind: "MonitoringDeviationClose",
        changes: [
          { field: "closure", label: "Closure", oldValue: null, newValue: "NotApplicableBeforeGoLive", items: null },
          { field: "deviations", label: "Deviations", oldValue: null, newValue: null, items: ["MD-1", "MD-2"] }
        ],
        expected: ["Not applicable: it was before the plan went live", "MD-1", "MD-2"],
        forbidden: ["NotApplicableBeforeGoLive"]
      },
      {
        kind: "IdentificationReplacement",
        changes: [
          { field: "isolate", label: "Isolate", oldValue: null, newValue: "ISO-9", items: null },
          { field: "identity", label: "Identity", oldValue: "E. coli", newValue: "Bacillus subtilis", items: null }
        ],
        expected: ["ISO-9", "E. coli", "Bacillus subtilis"],
        forbidden: []
      },
      {
        kind: "SampleCustomerChange",
        changes: [{ field: "customer", label: "Customer", oldValue: null, newValue: "C1 · Acme", items: null }],
        expected: ["No customer", "C1 · Acme"],
        forbidden: []
      },
      {
        kind: "SampleAddLaboratory",
        changes: [
          { field: "laboratory", label: "Laboratory", oldValue: null, newValue: "Chemistry", items: null },
          { field: "tests", label: "Tests to add", oldValue: null, newValue: null, items: ["PH", "ASSAY"] }
        ],
        expected: ["Chemistry", "PH", "ASSAY"],
        forbidden: []
      },
      {
        kind: "MonitoringWindowChange",
        changes: [{ field: "windowEnd", label: "Window end", oldValue: "2026-10-29", newValue: "2026-11-02", items: null }],
        expected: ["29 Oct 2026", "02 Nov 2026"],
        forbidden: []
      }
    ];

    for (const c of cases) {
      const view = renderDetail(makeRequest({ kind: c.kind, changes: c.changes }));
      for (const text of c.expected) {
        expect(view.container.textContent).toContain(text);
      }
      for (const raw of c.forbidden) {
        expect(view.container.textContent).not.toContain(raw);
      }
      view.unmount();
    }
  });

  it("clears the refuse reason on Discard while keeping it on error", async () => {
    const user = userEvent.setup();
    vi.mocked(signatureRequestService.refuse).mockRejectedValueOnce(new Error("Server failed"));

    renderDetail(makeRequest());
    await user.click(screen.getByRole("button", { name: "Refuse" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Refuse signature request" }));
    const input = dialog.getByRole("textbox", { name: /Reason for refusal/ }) as HTMLTextAreaElement;
    await user.type(input, "Temporary reason");
    await user.click(dialog.getByRole("button", { name: "Refuse request" }));
    expect(await dialog.findByText("Could not refuse this request.")).toBeTruthy();
    expect(input.value).toBe("Temporary reason");

    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    await user.click(confirm.getByRole("button", { name: /Discard/i }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Refuse signature request" })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Refuse" }));
    const reopened = within(await screen.findByRole("dialog", { name: "Refuse signature request" }));
    expect((reopened.getByRole("textbox", { name: /Reason for refusal/ }) as HTMLTextAreaElement).value).toBe("");
  });

  it("moves focus to the read-only status notice after a successful signature", async () => {
    const user = userEvent.setup();
    const signed = makeRequest({
      status: "Signed",
      canSign: false,
      canRefuse: false,
      canWithdraw: false,
      decidedByName: "QA Reviewer",
      decidedAtUtc: "2026-12-26T12:00:00Z",
      decisionReason: "Verified"
    });
    vi.mocked(signatureRequestService.sign).mockResolvedValueOnce(signed);

    function Host() {
      const [req, setReq] = useState(makeRequest());
      return <SignatureRequestDetail request={req} onUpdated={setReq} onReload={vi.fn()} />;
    }

    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <AuthProvider>
            <Host />
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>
    );

    await user.click(screen.getByRole("button", { name: "Sign and apply" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Void sample$/ }));
    await user.type(dialog.getByRole("textbox", { name: /Reason for signing/ }), "Verified");
    await user.type(dialog.getByLabelText(/Password/), "pw-1");
    await user.click(dialog.getByRole("button", { name: "Sign and apply" }));

    const notice = await screen.findByText(/Signed and applied\. This request is now read-only\./);
    await waitFor(() => expect(notice.closest("[tabindex='-1']")).toBe(document.activeElement));
  });

  it("says who it waits for only while it waits", () => {
    const { unmount } = renderDetail(makeRequest());
    expect(screen.getByText("Waiting for")).toBeTruthy();
    unmount();
    renderDetail(makeRequest({ status: "Signed", canSign: false, canRefuse: false }));
    expect(screen.queryByText("Waiting for")).toBeNull();
  });
});
