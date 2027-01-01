import rawArNewKeys from "../../ar-new-keys.json?raw";
import { describe, expect, it } from "vitest";

function findDuplicateJsonKeys(raw: string): string[] {
  const duplicates: string[] = [];
  let i = 0;

  const skip = () => {
    while (i < raw.length && /\s/.test(raw[i])) i += 1;
  };

  const parseString = (): string => {
    const start = i;
    i += 1;
    while (i < raw.length) {
      if (raw[i] === "\\") {
        i += 2;
        continue;
      }
      if (raw[i] === '"') {
        i += 1;
        return JSON.parse(raw.slice(start, i)) as string;
      }
      i += 1;
    }
    throw new Error(`Unterminated JSON string at offset ${start}`);
  };

  const parseValue = (path: string) => {
    skip();
    const ch = raw[i];
    if (ch === "{") {
      i += 1;
      skip();
      const seen = new Set<string>();
      if (raw[i] === "}") {
        i += 1;
        return;
      }
      while (i < raw.length) {
        skip();
        const key = parseString();
        const fullKey = path ? `${path}.${key}` : key;
        if (seen.has(key)) duplicates.push(fullKey);
        seen.add(key);
        skip();
        if (raw[i++] !== ":") throw new Error(`Expected ':' after ${fullKey}`);
        parseValue(fullKey);
        skip();
        if (raw[i] === ",") {
          i += 1;
          continue;
        }
        if (raw[i] === "}") {
          i += 1;
          return;
        }
        throw new Error(`Expected ',' or '}' in ${path || "<root>"}`);
      }
      return;
    }
    if (ch === "[") {
      i += 1;
      skip();
      if (raw[i] === "]") {
        i += 1;
        return;
      }
      let idx = 0;
      while (i < raw.length) {
        parseValue(`${path}[${idx}]`);
        idx += 1;
        skip();
        if (raw[i] === ",") {
          i += 1;
          continue;
        }
        if (raw[i] === "]") {
          i += 1;
          return;
        }
        throw new Error(`Expected ',' or ']' in ${path}`);
      }
      return;
    }
    if (ch === '"') {
      parseString();
      return;
    }
    while (i < raw.length && !/[\s,}\]]/.test(raw[i])) i += 1;
  };

  parseValue("");
  return duplicates;
}

describe("ar-new-keys.json integrity", () => {
  it("contains no duplicate JSON keys at any nesting level", () => {
    expect(findDuplicateJsonKeys(rawArNewKeys)).toEqual([]);
  });

  it("detector catches duplicate keys at root and nested levels", () => {
    expect(findDuplicateJsonKeys('{"labConfig":{"a":"1"},"labConfig":{"b":"2"}}')).toEqual(["labConfig"]);
    expect(findDuplicateJsonKeys('{"a":{"x":"1","x":"2"}}')).toEqual(["a.x"]);
  });
});
