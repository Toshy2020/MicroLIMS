// How server values are written on the media pages. Only the writing changes, never the value.

const RANGE = /^\s*(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?\s*(?:°C)?\s*$/;

const trimZeros = (value: string) => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);

// "30.00-35.00" becomes "30–35 °C". Anything that is not a number or a range is shown as sent.
export function formatTemperatureRange(value: string): string {
  const match = RANGE.exec(value);
  if (!match) return value;
  const [, low, high] = match;
  return `${[low, high].filter(Boolean).map(trimZeros).join("–")} °C`;
}

// The stored ATCC number may already start with "ATCC"; the label writes the word itself.
export const atccDigits = (value: string) => value.replace(/^\s*ATCC[\s:-]*/i, "");
