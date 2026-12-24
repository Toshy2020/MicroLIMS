export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function channel(value: string, maximum: number): number {
  const numeric = Number.parseFloat(value);
  return value.endsWith("%") ? numeric / 100 * maximum : numeric;
}

export function parseColor(input: string): Rgba {
  const color = input.trim().toLowerCase();
  const hex = /^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/.exec(color);
  if (hex) {
    const digits = hex[1].length <= 4 ? hex[1].replace(/./g, "$&$&") : hex[1];
    const [r, g, b, a = 255] = (digits.match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16));
    return { r, g, b, a: a / 255 };
  }

  const functional = /^(rgb|rgba|hsl|hsla)\(([^()]*)\)$/.exec(color);
  if (functional) {
    const values = functional[2].trim().split(/\s*[,/]\s*|\s+/);
    const [first, second, third, opacity = "1"] = values;
    const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/;
    if ((values.length === 3 || values.length === 4) && values.every((value) => numeric.test(value))) {
      const a = channel(opacity, 1);
      if (a >= 0 && a <= 1) {
        if (functional[1].startsWith("rgb")) {
          const [r, g, b] = [first, second, third].map((value) => channel(value, 255));
          if ([r, g, b].every((value) => value >= 0 && value <= 255)) return { r, g, b, a };
        } else if (!first.endsWith("%") && second.endsWith("%") && third.endsWith("%")) {
          const hue = ((Number(first) % 360) + 360) % 360;
          const saturation = channel(second, 1);
          const lightness = channel(third, 1);
          if (saturation >= 0 && saturation <= 1 && lightness >= 0 && lightness <= 1) {
            const amplitude = saturation * Math.min(lightness, 1 - lightness);
            const rgb = (offset: number) => {
              const k = (offset + hue / 30) % 12;
              return 255 * (lightness - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
            };
            return { r: rgb(0), g: rgb(8), b: rgb(4), a };
          }
        }
      }
    }
  }
  throw new Error(`Unsupported color: ${input}`);
}

// Source-over in sRGB. Keep fractional channels until after measurement.
export function composite(fg: Rgba, bg: Rgba): Rgba {
  const backgroundWeight = bg.a * (1 - fg.a);
  const a = fg.a + backgroundWeight;
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const blend = (front: number, back: number) => (front * fg.a + back * backgroundWeight) / a;
  return { r: blend(fg.r, bg.r), g: blend(fg.g, bg.g), b: blend(fg.b, bg.b), a };
}

// https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
export function relativeLuminance({ r, g, b, a }: Rgba): number {
  if (a !== 1) throw new Error("Composite translucent colors before measuring luminance.");
  const linear = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const foreground = relativeLuminance(fg);
  const background = relativeLuminance(bg);
  return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
}
