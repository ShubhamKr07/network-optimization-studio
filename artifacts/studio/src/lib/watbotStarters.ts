export interface StarterQ { id: string; text: string; tab?: string | null }
export type StarterBadge = "this-view" | "other-view" | null;
/** `generic`: the studio-generated per-view question; the ask request carries `starter: "view-generic"` for it (MPF-5, D-2). */
export interface OrderedStarter { id: string; text: string; badge: StarterBadge; generic: boolean }

/** viewLabel is the open view's sidebar label ("Distances"); used only for the generic fallback starter. */
export function orderStarters(questions: StarterQ[], activeTab: string | null, viewLabel: string | null): OrderedStarter[] {
  const plain = (q: StarterQ, badge: StarterBadge): OrderedStarter => ({ id: q.id, text: q.text, badge, generic: false });
  if (!activeTab) return questions.map(q => plain(q, null));
  const here = questions.filter(q => q.tab === activeTab).slice(0, 2);
  const rest = questions.filter(q => !here.includes(q));
  // MPF-10 (D-2): never generate a generic starter on the Result map; only authored ones lead there.
  const lead: OrderedStarter[] = here.length || activeTab === "output-map"
    ? here.map(q => plain(q, "this-view"))
    : [{ id: `view:${activeTab}`, text: `Explain what ${viewLabel ?? "this view"} shows and how I should read it.`, badge: "this-view", generic: true }];
  return [
    ...lead,
    // a third same-view question is not "for another view": it stays with the untagged ones
    ...rest.filter(q => !q.tab || q.tab === activeTab).map(q => plain(q, null)),
    ...rest.filter(q => q.tab && q.tab !== activeTab).map(q => plain(q, "other-view")),
  ];
}
