// Reads a request body without ever holding more than "limit" bytes in memory.
// Returns null when it is larger. The size header alone can be missing or wrong.
export async function readText(request: Request, limit: number): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "", size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function readJson(request: Request, limit: number): Promise<Record<string, unknown> | null> {
  try {
    const value = JSON.parse(await readText(request, limit) || "null");
    return typeof value === "object" && value && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
