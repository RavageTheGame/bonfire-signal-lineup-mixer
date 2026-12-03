export async function issueRequest(path: string, failure: string, body?: object) {
  const response = await fetch(path, {
    cache: "no-store",
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = typeof payload.error === "string" ? payload.error : failure;
    throw new Error(message);
  }
  return payload;
}
