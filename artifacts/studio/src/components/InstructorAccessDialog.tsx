import { useState } from "react";
import { useStartInstructorRequest, useConfirmInstructorRequest } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { describeWriteError } from "@/lib/describeWriteError";

type Step = "url" | "code" | "done";
const CODE_INVALID = "That code is not right, or it has expired. Close this and start again for a new code.";
const isCodeInvalid = (e: unknown) => (e as { data?: { error?: string } } | null)?.data?.error === "code_invalid";

/** IPD1.8: an existing student asks for instructor access. The code goes to the account's own address. */
export function InstructorAccessDialog({ open, onOpenChange, email }: { open: boolean; onOpenChange: (open: boolean) => void; email?: string }) {
  const start = useStartInstructorRequest();
  const confirm = useConfirmInstructorRequest();
  const [step, setStep] = useState<Step>("url");
  const [facultyUrl, setFacultyUrl] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    if (!next) { setStep("url"); setFacultyUrl(""); setCode(""); setError(null); start.reset(); confirm.reset(); }
    onOpenChange(next);
  }
  const fail = (e: unknown, fallback: string) => setError(isCodeInvalid(e) ? CODE_INVALID : describeWriteError(e, fallback));

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="dialog-instructor-access">
        <DialogHeader>
          <DialogTitle>Ask for Instructor Access</DialogTitle>
          <DialogDescription>{email ? `We send a code to ${email} to confirm it is you.` : "We send a code to your account email to confirm it is you."}</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive" data-testid="alert-request-error"><AlertDescription>{error}</AlertDescription></Alert>}
        {step === "url" && (
          <form className="grid gap-3" onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            start.mutate({ data: { facultyUrl } }, { onSuccess: () => setStep("code"), onError: (err) => fail(err, "Could not start your request.") });
          }}>
            <Label htmlFor="request-faculty-url">Your faculty page</Label>
            <Input id="request-faculty-url" type="url" placeholder="https://" value={facultyUrl} onChange={(e) => setFacultyUrl(e.target.value)} data-testid="input-request-faculty-url" />
            <Button type="submit" data-testid="button-send-request-code" disabled={!/^https?:\/\//i.test(facultyUrl) || start.isPending}>Send Me a Code</Button>
          </form>
        )}
        {step === "code" && (
          <form className="grid gap-3" onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            confirm.mutate({ data: { code } }, { onSuccess: () => setStep("done"), onError: (err) => fail(err, "Could not file your request.") });
          }}>
            <Label htmlFor="request-code">6-digit code</Label>
            <Input id="request-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="input-request-code" />
            <Button type="submit" data-testid="button-confirm-request" disabled={code.length !== 6 || confirm.isPending}>Confirm</Button>
          </form>
        )}
        {step === "done" && (
          <p data-testid="text-request-waiting">Your request is waiting for approval. When it is approved, the Instructor panel link appears the next time you load a page.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
