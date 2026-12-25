import { createContext } from "react";

// Asks the shell to read the second-factor status again after this page changed it, so its banner follows.
// Outside the shell there is no banner and nothing to do.
export const MfaStatusRefreshContext = createContext<() => void>(() => {});
