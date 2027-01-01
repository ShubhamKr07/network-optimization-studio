import { useState } from "react";

interface Props {
  email: string; onConfirm: (code: string) => void; onResend: () => void; onBack: () => void;
  confirming: boolean; resending: boolean; error: string | null; retryAfterSec: number | null;
  resendError?: string | null; resent?: boolean;
}

const waitText = (sec: number) => (sec < 90 ? `${sec} seconds` : `${Math.ceil(sec / 60)} minutes`);

/** The second step of sign-up: six digits from the email. The class names are the cover form's (`cover.css`). */
export function CodeStep({ email, onConfirm, onResend, onBack, confirming, resending, error, retryAfterSec, resendError, resent }: Props) {
  const [code, setCode] = useState("");
  return (
    <form data-testid="code-step" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) onConfirm(code); }}>
      <p className="note" role="status">We emailed a 6-digit code to <strong>{email}</strong>. It works for 10 minutes.</p>
      {error && <p className="note error" role="alert" data-testid="alert-code-error">{error}</p>}
      {resendError && <p className="note error" role="alert" data-testid="alert-resend-error">{resendError}</p>}
      {resent && <p className="note" role="status" data-testid="text-resend-sent">A new code is on its way.</p>}
      <div>
        <label htmlFor="signup-code">Code</label>
        <input id="signup-code" autoFocus data-testid="input-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6}
          value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      </div>
      <button type="submit" className="go" data-testid="button-confirm-code" disabled={code.length !== 6 || confirming}>
        {confirming ? "Checking…" : "Confirm and create account"}
      </button>
      <p className="hint">
        <button type="button" data-testid="button-resend-code" disabled={resending || retryAfterSec !== null} onClick={onResend}>Send a New Code</button>
        {retryAfterSec !== null && <span data-testid="text-resend-wait"> You can ask again in {waitText(retryAfterSec)}.</span>}
        {" "}<button type="button" data-testid="button-use-different-email" onClick={onBack}>Use a Different Email</button>
      </p>
    </form>
  );
}
