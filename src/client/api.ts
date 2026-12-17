export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json() as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // Keep the useful HTTP fallback.
    }
    throw new ApiError(message, response.status);
  }
  return response.json() as Promise<T>;
}

/** JSON request with a body, e.g. send("/library/4", "PATCH", { wantToWatch: true }). */
export function send<T>(path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body: unknown = {}): Promise<T> {
  return api<T>(path, { method, body: JSON.stringify(body) });
}

export const errorMessage = (reason: unknown, fallback = "Something went wrong") =>
  reason instanceof Error && reason.message ? reason.message : fallback;
