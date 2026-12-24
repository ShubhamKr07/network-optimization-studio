import { describe, expect, it } from "vitest";
import {
  capabilityGrid, demandGrid, setCapabilityCell, setCapabilityCost, setDemandCell,
} from "@/components/workspace/super/superTables";

const products = [{ id: "product-1", name: "Product Family 1" }, { id: "product-2", name: "Product Family 2" }];
const inputs = {
  products,
  customers: [{ id: "customer-1", city: "Los Angeles", state: "CA", lat: 34, lng: -118, status: "active" }],
  demand: [{ customerId: "customer-1", productId: "product-1", demand: 32007.5 }],
};
describe("Super demand grid (spec §4.4)", () => {
  it("pivots long rows into one row per customer, one column per product", () => {
    const g = demandGrid(inputs);
    expect(g.rows).toEqual([{ customerId: "customer-1", values: { "product-1": 32007.5, "product-2": 0 }, total: 32007.5 }]);
    expect(g.productIds).toEqual(["product-1", "product-2"]);
  });
  it("writes an edit back as a long row, creating it when absent, without touching the shape", () => {
    const next = setDemandCell(inputs.demand, "customer-1", "product-2", 100);
    expect(next).toEqual([
      { customerId: "customer-1", productId: "product-1", demand: 32007.5 },
      { customerId: "customer-1", productId: "product-2", demand: 100 },
    ]);
  });
  it("editing an existing cell rewrites only that row and keeps order", () => {
    expect(setDemandCell(inputs.demand, "customer-1", "product-1", 5)).toEqual([{ customerId: "customer-1", productId: "product-1", demand: 5 }]);
  });
});

describe("Super capability grid (spec §4.4)", () => {
  const caps = [
    { plantId: "plant-1", productId: "product-1", capacity: 100, costPerUnit: 2 },
    { plantId: "plant-1", productId: "product-2", capacity: 50, costPerUnit: 2 },
  ];
  const net = { products, plants: [{ id: "plant-1" }, { id: "plant-2" }], plantProducts: caps };
  it("pivots to one row per plant with Total and the plant's cost", () => {
    const g = capabilityGrid(net);
    expect(g.rows[0]).toEqual({ plantId: "plant-1", values: { "product-1": 100, "product-2": 50 }, total: 150, costPerUnit: 2 });
    expect(g.rows[1]).toEqual({ plantId: "plant-2", values: { "product-1": 0, "product-2": 0 }, total: 0, costPerUnit: 0 });
  });
  it("a cell edit creates the row inheriting the plant's cost; 0 is stored, not dropped", () => {
    expect(setCapabilityCell(caps, "plant-1", "product-1", 0)[0]).toEqual({ ...caps[0], capacity: 0 });
    expect(setCapabilityCell(caps.slice(0, 1), "plant-1", "product-2", 9)[1]).toEqual({ plantId: "plant-1", productId: "product-2", capacity: 9, costPerUnit: 2 });
  });
  it("the cost column writes to every row of that plant only", () => {
    const next = setCapabilityCost([...caps, { plantId: "plant-2", productId: "product-1", capacity: 1, costPerUnit: 7 }], "plant-1", 3);
    expect(next.map(r => r.costPerUnit)).toEqual([3, 3, 7]);
  });
});
