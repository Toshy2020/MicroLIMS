export type SerialDataBits = 7 | 8;
export type SerialParity = "none" | "even" | "odd";
export type SerialStopBits = 1 | 2;

export interface SerialOpenOptions {
  baudRate: number;
  dataBits?: SerialDataBits;
  parity?: SerialParity;
  stopBits?: SerialStopBits;
}

export interface SerialPortStreamReadable {
  getReader(): {
    read(): Promise<{ value?: Uint8Array; done: boolean }>;
    releaseLock(): void;
    cancel(reason?: unknown): Promise<void>;
  };
}

export interface SerialPortStreamWritable {
  getWriter(): {
    write(chunk: Uint8Array): Promise<void>;
    releaseLock(): void;
  };
}

export interface WebSerialPort {
  readable?: SerialPortStreamReadable | null;
  writable?: SerialPortStreamWritable | null;
  open(options: SerialOpenOptions): Promise<void>;
  close(): Promise<void>;
}

interface NavigatorWithSerial {
  serial?: {
    requestPort(): Promise<WebSerialPort>;
  };
}

export const DEFAULT_SERIAL_CONFIG: Required<SerialOpenOptions> = {
  baudRate: 9600,
  dataBits: 8,
  parity: "none",
  stopBits: 1
};

export function isWebSerialSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  const serial = (navigator as NavigatorWithSerial).serial;
  return Boolean(serial && typeof serial.requestPort === "function");
}

export async function requestPort(): Promise<WebSerialPort> {
  if (!isWebSerialSupported()) {
    throw new Error("Web Serial is not supported in this browser.");
  }
  const serial = (navigator as NavigatorWithSerial).serial!;
  return serial.requestPort();
}

export async function open(port: WebSerialPort, options: SerialOpenOptions): Promise<void> {
  await port.open({
    baudRate: options.baudRate,
    dataBits: options.dataBits ?? DEFAULT_SERIAL_CONFIG.dataBits,
    parity: options.parity ?? DEFAULT_SERIAL_CONFIG.parity,
    stopBits: options.stopBits ?? DEFAULT_SERIAL_CONFIG.stopBits
  });
}

export function onFrame(port: WebSerialPort, cb: (rawFrame: string) => void): () => void {
  let cancelled = false;
  const readable = port.readable;
  if (!readable) {
    return () => {
      cancelled = true;
    };
  }

  const reader = readable.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let buffer = "";

  const emitCompleteLines = () => {
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const rawLine = buffer.slice(0, newlineIndex).replace(/\r$/, "");
      buffer = buffer.slice(newlineIndex + 1);
      if (rawLine.trim().length > 0) {
        cb(rawLine);
      }
      newlineIndex = buffer.indexOf("\n");
    }
  };

  void (async () => {
    try {
      while (!cancelled) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          emitCompleteLines();
          if (buffer.trim().length > 0) {
            cb(buffer.replace(/\r$/, ""));
            buffer = "";
          }
          break;
        }
        if (value && value.length > 0) {
          buffer += decoder.decode(value, { stream: true });
          emitCompleteLines();
        }
      }
    } catch {
      // Stream closed or cancelled during disconnect/unmount.
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore if already released.
      }
    }
  })();

  return () => {
    cancelled = true;
    void reader.cancel().catch(() => {
      // Ignore cancel errors on already-closed ports.
    });
  };
}

export async function write(port: WebSerialPort, bytes: Uint8Array): Promise<void> {
  if (!port.writable) {
    throw new Error("Serial port is not writable.");
  }
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

export async function close(port: WebSerialPort): Promise<void> {
  await port.close();
}

export function parseSerialConfigFromFormatJson(configJson?: string | null): Required<SerialOpenOptions> {
  if (!configJson || !configJson.trim()) {
    return { ...DEFAULT_SERIAL_CONFIG };
  }
  try {
    const parsed = JSON.parse(configJson) as Record<string, unknown>;
    const baudRaw = typeof parsed.baudRate === "number" && Number.isFinite(parsed.baudRate) && parsed.baudRate > 0
      ? Math.trunc(parsed.baudRate)
      : DEFAULT_SERIAL_CONFIG.baudRate;
    const dataBitsRaw = parsed.dataBits === 7 || parsed.dataBits === 8 ? parsed.dataBits : DEFAULT_SERIAL_CONFIG.dataBits;
    const parityRaw =
      parsed.parity === "none" || parsed.parity === "even" || parsed.parity === "odd"
        ? parsed.parity
        : DEFAULT_SERIAL_CONFIG.parity;
    const stopBitsRaw = parsed.stopBits === 1 || parsed.stopBits === 2 ? parsed.stopBits : DEFAULT_SERIAL_CONFIG.stopBits;
    return {
      baudRate: baudRaw,
      dataBits: dataBitsRaw,
      parity: parityRaw,
      stopBits: stopBitsRaw
    };
  } catch {
    return { ...DEFAULT_SERIAL_CONFIG };
  }
}

export function getReadCommandFromFormatJson(configJson?: string | null, parserKey?: string | null): string {
  if (configJson && configJson.trim()) {
    try {
      const parsed = JSON.parse(configJson) as Record<string, unknown>;
      if (typeof parsed.readCommand === "string" && parsed.readCommand.length > 0) {
        return parsed.readCommand;
      }
    } catch {
      // Fall back to parser default below.
    }
  }
  if (parserKey === "sbi") {
    return "P\r\n";
  }
  return "S\r\n";
}

export const serialPort = {
  isWebSerialSupported,
  requestPort,
  open,
  onFrame,
  write,
  close,
  parseSerialConfigFromFormatJson,
  getReadCommandFromFormatJson
};
