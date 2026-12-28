import { TERMS } from "@/components/workspace/ResultCard";

/** MUX-17 (D-25): term help UNDER a table, from the shared TERMS. No header button, no DataTable change. */
export function TableTermsNote({ terms, id }: { terms: readonly string[]; id: string }) {
  return (
    <section aria-label="About these columns" id={id} className="px-2 py-1 text-xs text-muted-foreground">
      <dl className="space-y-0.5">
        {terms.map(t => {
          const definition = TERMS[t];
          if (!definition) throw new Error(`TableTermsNote: no TERMS entry for "${t}"`);
          return (
            <div key={t} className="flex gap-1">
              <dt className="font-medium">{t}</dt>
              <dd>{definition}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
