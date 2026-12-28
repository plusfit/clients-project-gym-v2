import { HttpContext, HttpContextToken } from "@angular/common/http";

/**
 * Marks a request whose caller shows its own errors next to the action that failed.
 * The global error toast is skipped, and a plain connection failure does not end the session.
 * A 401 still goes through the usual token refresh.
 */
export const INLINE_ERRORS = new HttpContextToken<boolean>(() => false);

export const withInlineErrors = (): HttpContext => new HttpContext().set(INLINE_ERRORS, true);
