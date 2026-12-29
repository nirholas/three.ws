/** Failure from the three.ws API or from reaching it. `code` is stable and drives the copy shown to the user. */
export class ApiError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [status]
   * @param {number|null} [retryAfterSeconds]
   */
  constructor(code, message, status = 0, retryAfterSeconds = null) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The API answers errors in two shapes: `{error:{code,message}}` and `{error:'code', message}`. */
export function parseErrorBody(body) {
  const b = body && typeof body === "object" ? body : {};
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

/** @param {Response} res */
export async function errorFromResponse(res) {
  let body = null;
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
export function describeError(error) {
  if (!(error instanceof ApiError)) {
    return "Something went wrong. Try again in a moment.";
  }
  if (error.code === "network") {
    return "Could not reach three.ws. Check your connection and try again.";
  }
  if (error.code === "timeout") {
    return "The model is taking longer than expected. It will appear in My models when it finishes.";
  }
  if (error.code === "cancelled") return "Cancelled.";
  if (error.status === 401 || error.status === 403) {
    return "three.ws did not accept your API key. Create a new key and paste it again.";
  }
  if (error.status === 429) {
    return error.retryAfterSeconds
      ? `Too many requests. Try again in ${error.retryAfterSeconds} seconds.`
      : "Too many requests. Wait a minute and try again.";
  }
  if (error.status === 402) {
    return "Your three.ws account is out of generation credits. Add credits at three.ws, then try again.";
  }
  if (error.status >= 500) {
    return "three.ws is having trouble right now. Try again in a minute.";
  }
  return error.message || "The request failed. Try again.";
}
