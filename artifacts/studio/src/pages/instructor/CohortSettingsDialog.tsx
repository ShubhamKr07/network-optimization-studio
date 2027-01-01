import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useUpdateCohort, useDeleteCohort, getListCohortsQueryKey, type Cohort } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { describeWriteError } from "@/lib/describeWriteError";

type Props = { cohort: Cohort; open: boolean; onOpenChange: (open: boolean) => void; onDeleted: () => void };

export function CohortSettingsDialog({ cohort, open, onOpenChange, onDeleted }: Props) {
  const queryClient = useQueryClient();
  const update = useUpdateCohort();
  const del = useDeleteCohort();
  const [name, setName] = useState(cohort.name);
  const [term, setTerm] = useState(cohort.term ?? "");
  const [domain, setDomain] = useState(cohort.studentDomain ?? "");
  // Reopening shows the saved cohort, not a half-typed edit. Keyed on `open` (not the close handler) so a save
  // that has just refreshed the cohort is what the next open reads.
  useEffect(() => {
    if (!open) return;
    setName(cohort.name); setTerm(cohort.term ?? ""); setDomain(cohort.studentDomain ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  }, [open]);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Only changed fields are sent; a cleared term or domain is null, not an empty string.
  const data = {
    ...(name !== cohort.name && { name }),
    ...(term !== (cohort.term ?? "") && { term: term.trim() || null }),
    ...(domain !== (cohort.studentDomain ?? "") && { studentDomain: domain.trim() || null }),
  };
  const changed = Object.keys(data).length > 0;
  const refresh = () => void queryClient.invalidateQueries({ queryKey: getListCohortsQueryKey() });

  function handleOpenChange(next: boolean) {
    if (!next) { setTyped(""); setError(null); update.reset(); del.reset(); }
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="dialog-cohort-settings">
        <DialogHeader>
          <DialogTitle>Cohort Settings</DialogTitle>
          <DialogDescription>Rename the cohort or change its term and student email domain.</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive" data-testid="alert-cohort-error"><AlertDescription>{error}</AlertDescription></Alert>}
        <form className="grid gap-3" onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          update.mutate({ id: cohort.id, data }, {
            onSuccess: () => { refresh(); handleOpenChange(false); },
            onError: (err) => setError(describeWriteError(err, "Could not save the cohort.")),
          });
        }}>
          <Label htmlFor="settings-name">Name</Label>
          <Input id="settings-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} data-testid="input-settings-name" />
          <Label htmlFor="settings-term">Term</Label>
          <Input id="settings-term" maxLength={60} value={term} onChange={(e) => setTerm(e.target.value)} data-testid="input-settings-term" />
          <Label htmlFor="settings-domain">Student email domain</Label>
          <Input id="settings-domain" value={domain} onChange={(e) => setDomain(e.target.value)} data-testid="input-settings-domain" />
          <Button type="submit" disabled={!changed || !name.trim() || update.isPending} data-testid="button-save-cohort">Save</Button>
        </form>
        <section className="grid gap-2 border-t pt-3" aria-label="Delete this cohort">
          <h3 className="text-sm font-semibold">Delete this cohort</h3>
          <p className="text-xs text-muted-foreground">This removes the cohort and its class list. Students keep their accounts and their work. Type the cohort name to confirm.</p>
          <Label htmlFor="confirm-cohort-name">Cohort name</Label>
          <Input id="confirm-cohort-name" value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="input-confirm-cohort-name" />
          <Button type="button" variant="destructive" disabled={typed.trim() !== cohort.name || del.isPending} data-testid="button-confirm-delete-cohort"
            onClick={() => {
              setError(null);
              del.mutate({ id: cohort.id, data: { confirmName: typed.trim() } }, {
                onSuccess: () => { refresh(); onDeleted(); handleOpenChange(false); },
                onError: (err) => setError(describeWriteError(err, "Could not delete the cohort.")),
              });
            }}>Delete Cohort</Button>
        </section>
      </DialogContent>
    </Dialog>
  );
}
