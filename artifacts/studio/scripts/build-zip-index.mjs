#!/usr/bin/env node
// Re-runnable extraction: builds `src/lib/zip-us.json` from the US Census
// Bureau's 2023 Gazetteer Files (ZIP Code Tabulation Areas) — public domain
// (17 U.S.C. §105), same source family as `build-gazetteer.mjs`.
//
// Source: https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_zcta_national.zip
// (tab-delimited; columns: GEOID, ALAND, AWATER, ALAND_SQMI, AWATER_SQMI, INTPTLAT, INTPTLONG)
//
// Output shape: { "66101": [39.12, -94.63], ... } — centroids rounded to 3 dp
// (~100 m), keys sorted for a stable diff. A ZCTA has no place name; the
// student-facing label comes from the nearest gazetteer city at search time.
//
// Usage: node scripts/build-zip-index.mjs   (needs network access to census.gov)
// Writes src/lib/zip-us.json and src/lib/zip-us.checksum.txt (sha256).

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import zlib from "node:zlib";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "lib");
const SOURCE_URL =
  "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_zcta_national.zip";
const ENTRY = "2023_Gaz_zcta_national.txt";

/** Minimal single-entry ZIP reader (same approach as build-gazetteer.mjs). */
function readZipEntry(buf, name) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a valid zip file");
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = buf.readUInt16LE(eocd + 10); n > 0; n--) {
    const method = buf.readUInt16LE(off + 10);
    const size = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    if (buf.toString("utf8", off + 46, off + 46 + nameLen) === name) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error(`unsupported zip compression method ${method}`);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`entry ${name} not found in zip`);
}

const res = await fetch(SOURCE_URL);
if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
const lines = readZipEntry(Buffer.from(await res.arrayBuffer()), ENTRY).toString("utf8").split("\n").filter((l) => l.trim());
const header = lines[0].split("\t").map((h) => h.trim());
const col = Object.fromEntries(header.map((h, i) => [h, i]));

const out = {};
for (const line of lines.slice(1)) {
  const f = line.split("\t");
  const zip = f[col.GEOID].trim();
  const lat = parseFloat(f[col.INTPTLAT]);
  const lng = parseFloat(f[col.INTPTLONG]);
  if (!/^\d{5}$/.test(zip) || Number.isNaN(lat) || Number.isNaN(lng)) continue;
  out[zip] = [Math.round(lat * 1000) / 1000, Math.round(lng * 1000) / 1000];
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
const json = JSON.stringify(sorted) + "\n";
writeFileSync(path.join(dir, "zip-us.json"), json);
writeFileSync(path.join(dir, "zip-us.checksum.txt"), `${createHash("sha256").update(json).digest("hex")}  zip-us.json\n`);
console.log(`Wrote ${Object.keys(sorted).length} ZIPs, ${json.length} bytes`);
