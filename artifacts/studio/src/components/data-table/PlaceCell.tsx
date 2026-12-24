// MPR-1 (spec §4.2 "place", D8) — "City, ST" with the ID as a quiet second line.
export function PlaceCell({ name, id }: { name: string; id: string }) {
  return (
    <span className="block leading-tight">
      <span className="block font-medium">{name}</span>
      <span className="block whitespace-nowrap font-mono text-xs text-muted-foreground">{id}</span>
    </span>
  );
}
