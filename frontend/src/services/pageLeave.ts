// A page that warns before it is left (beforeunload) must stay quiet when the application itself
// leaves, such as the redirect to sign-in after the session ended.
let leaving = false;

export function leaveForPage(url: string): void {
  leaving = true;
  window.location.href = url;
}

export const isLeavingOnPurpose = (): boolean => leaving;

export function resetPageLeaveForTest(): void {
  leaving = false;
}
