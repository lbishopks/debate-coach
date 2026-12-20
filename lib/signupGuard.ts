// Stops "Sign up" from quietly logging people into an account they already have.
//
// Clerk's sign-up box shows "That email address is taken" when someone types an email that already
// has an account. But "Continue with Google" with an email that already has an account just logs
// them into it, with no message. We note when Google is tapped inside the sign-up box, and when they
// come back logged in to an account that existed before that tap, we log them out and say why.

const KEY = "dc.signupGoogleAt";
const FRESH_MS = 30 * 60 * 1000; // only trust a tap from the last 30 minutes
const SLACK_MS = 60 * 1000; // clock difference allowed between this device and Clerk

/** Watch for "Continue with Google" (or any social button) tapped inside a Clerk sign-up box. */
export function watchSignUpSocial(): () => void {
  const onClick = (e: MouseEvent) => {
    const el = e.target instanceof Element ? e.target : null;
    if (!el?.closest(".cl-signUp-root")) return;
    if (!el.closest(".cl-socialButtonsBlockButton, .cl-socialButtonsIconButton")) return;
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch {}
  };
  document.addEventListener("click", onClick, true);
  return () => document.removeEventListener("click", onClick, true);
}

/**
 * Call once when someone arrives logged in. True when they tapped Google in the sign-up box
 * and landed in an account that was made before that tap (so it already existed).
 */
export function signedUpIntoOldAccount(createdAt: Date | null | undefined): boolean {
  if (typeof window === "undefined") return false;
  let at = 0;
  try {
    at = Number(localStorage.getItem(KEY) || 0);
    localStorage.removeItem(KEY);
  } catch {
    return false;
  }
  if (!at || !createdAt || Date.now() - at > FRESH_MS) return false;
  return createdAt.getTime() < at - SLACK_MS;
}

/** Shown on the front page after we log them back out. */
export const EXISTS_PARAM = "account";
export const EXISTS_VALUE = "exists";
