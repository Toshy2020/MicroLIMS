let reloadHandler: () => void = () => {
  window.location.reload();
};

export function reloadPage(): void {
  reloadHandler();
}

export function setReloadPageHandler(handler: (() => void) | null): void {
  reloadHandler = handler ?? (() => window.location.reload());
}
