import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCreateCohort, getListCohortsQueryKey, type Cohort } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { describeWriteError } from "@/lib/describeWriteError";

export function NewCohortDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: (c: Cohort) => void }) {
  const queryClient = useQueryClient();
  const create = useCreateCohort();
  const [name, setName] = useState("");
  const [term, setTerm] = useState("");
  const [domain, setDomain] = useState("");
  const [error, setError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    if (!next) { setName(""); setTerm(""); setDomain(""); setError(null); create.reset(); }
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="dialog-new-cohort">
        <form className="grid gap-3" onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          create.mutate({ data: { name, term, studentDomain: domain } }, {
            onSuccess: (created) => {
              void queryClient.invalidateQueries({ queryKey: getListCohortsQueryKey() });
              onCreated(created);
              handleOpenChange(false);
            },
            onError: (err) => setError(describeWriteError(err, "Could not create the cohort.")),
          });
        }}>
          <DialogHeader>
            <DialogTitle>New Cohort</DialogTitle>
            <DialogDescription>A cohort is one class. Students join it with a class link.</DialogDescription>
          </DialogHeader>
          {error && <Alert variant="destructive" data-testid="alert-cohort-error"><AlertDescription>{error}</AlertDescription></Alert>}
          <Label htmlFor="cohort-name">Name</Label>
          <Input id="cohort-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} data-testid="input-cohort-name" />
          <Label htmlFor="cohort-term">Term (optional)</Label>
          <Input id="cohort-term" maxLength={60} value={term} onChange={(e) => setTerm(e.target.value)} data-testid="input-cohort-term" />
          <Label htmlFor="cohort-domain">Student email domain (optional)</Label>
          <Input id="cohort-domain" placeholder="example.edu" value={domain} onChange={(e) => setDomain(e.target.value)} data-testid="input-cohort-domain" />
          <Button type="submit" disabled={!name.trim() || create.isPending} data-testid="button-create-cohort">Create Cohort</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
