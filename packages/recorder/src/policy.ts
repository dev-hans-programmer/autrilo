export function normalizeRecorderOrigin(value: string): string {
  return new URL(value).origin.toLowerCase();
}

export function isRecorderUrlAllowed(value: string, allowedOrigins: Iterable<string>): boolean {
  try {
    const url = new URL(value);
    const normalizedOrigins = new Set([...allowedOrigins].map(normalizeRecorderOrigin));
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username === "" &&
      url.password === "" &&
      normalizedOrigins.has(url.origin.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function safeRecorderOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return "invalid URL";
  }
}
