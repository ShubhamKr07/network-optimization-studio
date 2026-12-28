// MUX-8 (D-19) — the only way a saved distance override is deleted: an explicit, counted confirmation.
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export const NO_OVERRIDES_REASON = "No overrides to clear";

export function ClearOverridesConfirm({ count, noun = "distance override", onConfirm, onCancel }: {
  count: number;
  noun?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <AlertDialog open onOpenChange={o => { if (!o) onCancel(); }}>
      <AlertDialogContent data-testid="clear-overrides-confirm">
        <AlertDialogHeader>
          <AlertDialogTitle>Clear Overrides</AlertDialogTitle>
          <AlertDialogDescription data-testid="clear-overrides-count">
            Clear {count} {noun}{count === 1 ? "" : "s"} from this scenario?
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="clear-overrides-cancel">Cancel</AlertDialogCancel>
          <AlertDialogAction data-testid="clear-overrides-confirm-button" onClick={onConfirm}>Clear Overrides</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
