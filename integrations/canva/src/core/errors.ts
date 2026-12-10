/** Failure from the three.ws API or from reaching it. `code` is stable and drives the copy shown to the user. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds: number | null;

  constructor(
    code: string,
    message: string,
    status = 0,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

type ErrorBody = {
  error?: string | { code?: string; message?: string };
  message?: string;
};

/** The API answers errors in two shapes: `{error:{code,message}}` and `{error:'code', message}`. */
export function parseErrorBody(body: unknown): {
  code: string;
  message: string;
} {
  const b = (body && typeof body === "object" ? body : {}) as ErrorBody;
  if (b.error && typeof b.error === "object") {
    return {
      code: b.error.code || "request_failed",
      message: b.error.message || b.message || "",
    };
  }
  return {
    code: typeof b.error === "string" ? b.error : "request_failed",
    message: b.message || "",
  };
}

export async function errorFromResponse(res: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const { code, message } = parseErrorBody(body);
  const retry = Number(res.headers.get("retry-after"));
  return new ApiError(
    code,
    message,
    res.status,
    Number.isFinite(retry) && retry > 0 ? retry : null,
  );
}

/** Plain-language text for any failure, with the next step the user can take. */
export function describeError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "Something went wrong. Try again in a moment.";
  }
  switch (true) {
    case error.code === "network":
      return "Could not reach three.ws. Check your connection and try again.";
    case error.code === "timeout":
      return "The model is taking longer than expected. It will appear in your library when it finishes.";
    case error.code === "cancelled":
      return "Cancelled.";
    case error.status === 401 || error.status === 403:
      return "three.ws did not accept your API key. Create a new key and paste it again.";
    case error.status === 429: {
      const wait = error.retryAfterSeconds;
      return wait
        ? `Too many requests. Try again in ${wait} seconds.`
        : "Too many requests. Wait a minute and try again.";
    }
    case error.status === 402:
      return "Your three.ws account is out of generation credits. Add credits at three.ws, then try again.";
    case error.status >= 500:
      return "three.ws is having trouble right now. Try again in a minute.";
    default:
      return error.message || "The request failed. Try again.";
  }
}
