import { useEffect, useState } from "react";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import type { SignatureMeaningCode } from "../../services/signatureMeaningService";

// The server's signature sentence for a QA approval, with a way to ask again after a failed load.
export function useQaMeaning(code: SignatureMeaningCode, active: boolean) {
  const [retrying, setRetrying] = useState(false);
  const meaning = useSignatureMeaning(active && !retrying ? code : null);
  // Dropping the subscription for one render makes the next one request the catalogue again.
  useEffect(() => { if (retrying) setRetrying(false); }, [retrying]);
  return { meaning: meaning.text ?? "", meaningLoading: meaning.loading || retrying, onRetryMeaning: () => setRetrying(true) };
}
