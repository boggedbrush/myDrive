import { AxiosError } from "axios";

/** The HTTP status of a failed API call, or 0 when there is none. */
export const errorStatus = (error: unknown) =>
  error instanceof AxiosError ? error.response?.status || 0 : 0;

/** The server's plain-text message, when it sent a short one. */
const serverText = (error: unknown) => {
  if (!(error instanceof AxiosError)) return "";
  const data = error.response?.data;
  return typeof data === "string" && data.length < 200 ? data : "";
};

/**
 * A message the user can act on for a failed API call: too many requests
 * (429, with the server's wait time), a request too large (413), or a
 * request the server refused with a reason (400). Anything else gets the
 * caller's fallback.
 */
export const apiErrorMessage = (error: unknown, fallback: string) => {
  switch (errorStatus(error)) {
    case 429:
      return serverText(error) || "Too many requests. Wait a few minutes and try again.";
    case 413:
      return "That’s too much to send at once. Try fewer items.";
    case 400: {
      const text = serverText(error);
      return text && text !== "Invalid ID" ? `${text}.` : fallback;
    }
    default:
      return fallback;
  }
};
