import { useEffect, useState } from "react";
import type L from "leaflet";
import { Button } from "@/components/ui/button";

/** MUX-7 — "Pick on map": the create dialog steps aside, the next map click returns its coordinates, Esc cancels. */
export function usePickOnMap(active: boolean) {
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (!picking) return;
    const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && setPicking(false);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [picking]);

  // The flow ended (dialog submitted or cancelled): forget it so the next dialog starts clean.
  useEffect(() => {
    if (!active) {
      setPicking(false);
      setPicked(null);
    }
  }, [active]);

  return {
    picking,
    picked,
    start: () => setPicking(true),
    cancel: () => setPicking(false),
    /** Map-click hook: true when the click was consumed as a pick. */
    consume(e: L.LeafletMouseEvent): boolean {
      if (!picking) return false;
      setPicked({ lat: e.latlng.lat, lng: e.latlng.lng });
      setPicking(false);
      return true;
    },
  };
}

export function PickStatusBar({ label, onCancel }: { label: string; onCancel: () => void }) {
  return (
    <div className="flex items-center gap-2 text-xs bg-warning-bg border border-warning-border rounded px-2 py-1" data-testid="armed-status-bar">
      <span>Click a map location to place the new {label} — Esc to cancel</span>
      <Button size="sm" variant="outline" className="h-6 text-2xs" onClick={onCancel} data-testid="button-armed-cancel">
        Cancel
      </Button>
    </div>
  );
}
