import L from "leaflet";
import { describe, it, expect } from "vitest";

describe("leaflet pan animation outliving teardown", () => {
  it("a pan started while the map is being removed leaves no pending animation that throws", async () => {
    const errors: unknown[] = [];
    const onErr = (e: ErrorEvent) => { errors.push(e.error ?? e.message); e.preventDefault(); };
    window.addEventListener("error", onErr);
    const el = document.createElement("div");
    Object.defineProperty(el, "clientWidth", { value: 800 });
    Object.defineProperty(el, "clientHeight", { value: 600 });
    document.body.appendChild(el);
    const map = L.map(el, { center: [40, -90], zoom: 5 });
    map.on("unload", () => { map.panBy([300, 0], { animate: true, duration: 0.25 }); });
    map.remove();
    el.remove();
    await new Promise((r) => setTimeout(r, 600));
    window.removeEventListener("error", onErr);
    expect(errors).toEqual([]);
  });
});
