// MPR-1 (spec §4.2) — the one place table numbers are formatted. Adapters pass
// display-unit values (they already convert mi/km); this only formats.
const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
// CX2 — decide decimals on the value as it will display (rounded to 0.1), so 9.96 shows "10", never "10.0".
export const formatDistance = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return Math.abs(r) < 10 ? r.toFixed(1) : nf0.format(Math.round(v));
};
export const formatQuantity = (v: number) => nf0.format(Math.round(v));
export const formatMoney = (v: number) => nf0.format(Math.round(v));
export const formatRate = (v: number) => v.toFixed(2);
export const formatShare = (v: number) => `${Math.round(v)}%`;
