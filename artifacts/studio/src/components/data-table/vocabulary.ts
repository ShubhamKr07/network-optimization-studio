// MPR-1 (spec §4.5) — the only source of table header words. Sentence case.
export const HEADER = {
  id: "ID", name: "Name", product: "Product", plant: "Plant", warehouse: "Warehouse", customer: "Customer",
  mine: "Mine", station: "Station", refinery: "Refinery", from: "From", to: "To", leg: "Leg", city: "City", state: "State",
  latitude: "Latitude", longitude: "Longitude", zip: "ZIP", status: "Status",
  demand: "Demand", demandServed: "Demand served", flow: "Flow", distance: "Distance", distanceBand: "Distance band",
  capacity: "Capacity", costPerUnit: "Cost per unit", rate: "Rate", minimum: "Minimum", cost: "Cost", base: "Base",
  override: "Override", utilization: "Utilization", share: "Share of demand", customersServed: "Customers served",
  actualProduction: "Actual production", enabledCapacity: "Enabled capacity", products: "Products", total: "Total",
} as const;
export const HEADER_VALUES: ReadonlySet<string> = new Set(Object.values(HEADER));
