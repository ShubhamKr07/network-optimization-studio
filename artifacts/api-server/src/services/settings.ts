import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { db, appSettingsTable, usersTable } from "@workspace/db";
import { logger } from "../lib/logger.js";

// IPD1.4 -- the typed settings registry (spec §10). Phase 1 keys only; Phase 2 and 3 add theirs with their phases.
// Resolution order: database row, then env var, then default. Cached 30 s in process; a write invalidates.

const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const domainList = z.array(z.string().max(253).regex(DOMAIN)).max(5000);

// The prototype's lists, verbatim (artifacts/.../proto.html UNIS, STUDENT_HOSTS) plus the personal-mail literals of its PERSONAL regex.
export const UNIVERSITY_DOMAINS = (
  "northwestern.edu dartmouth.edu psu.edu cornell.edu columbia.edu nyu.edu illinois.edu umich.edu uw.edu osu.edu maricopa.edu ccac.edu utoronto.ca mcgill.ca ubc.ca uwaterloo.ca " +
  "manchester.ac.uk imperial.ac.uk ucl.ac.uk ed.ac.uk cam.ac.uk tudelft.nl tum.de lmu.de kth.se aalto.fi ku.dk iitm.ac.in iitb.ac.in nitt.edu bits-pilani.ac.in anu.edu.au sydney.edu.au " +
  "unimelb.edu.au unsw.edu.au nus.edu.sg nus.edu hku.hk cuhk.edu.hk ntu.edu.tw usp.br unicamp.br uc.cl uchile.cl unam.mx example.edu"
).split(" ");
// Literal personal domains. The provider-name x any-TLD pattern (gmail.com, gmail.co.uk, ...) stays in code (emailCheck.ts).
export const PERSONAL_DOMAINS = ["me.com", "mac.com", "proton.me", "mail.com"];
export const STUDENT_HOST_DOMAINS = (
  "u.nus.edu u.northwestern.edu mail.utoronto.ca mail.mcgill.ca uni.sydney.edu.au connect.hku.hk link.cuhk.edu.hk campus.lmu.de ug.uchile.cl dac.unicamp.br m.unicamp.br buckeyemail.osu.edu"
).split(" ");

interface BaseDef { label: string; description: string; sentence: string }
interface NumberDef extends BaseDef {
  kind: "number"; schema: z.ZodNumber; default: number; min: number; max: number; env?: string; envOk?: (n: number) => boolean;
}
interface DomainsDef extends BaseDef { kind: "domains"; schema: z.ZodArray<z.ZodString>; default: string[]; min: 0; max: 5000 }
export type SettingDef = NumberDef | DomainsDef;

export const SETTING_DEFS = {
  "watbot.monthlyCapUsd": {
    kind: "number", label: "WatBot monthly cap (USD)", description: "Tutor answers stop for everyone when the month's WatBot spend reaches this. 0 turns WatBot off.",
    sentence: "WatBot monthly cap must be a number from 0 to 500.",
    schema: z.number().min(0).max(500), default: 10, min: 0, max: 500, env: "WATBOT_MONTHLY_USD", envOk: (n) => n > 0,
  },
  "watbot.studentDailyLimit": {
    kind: "number", label: "Student daily limit", description: "Questions one student can ask WatBot in a rolling 24 hours.",
    sentence: "Student daily limit must be a whole number from 1 to 500.",
    schema: z.number().int().min(1).max(500), default: 50, min: 1, max: 500,
  },
  "emailCheck.universityDomains": {
    kind: "domains", label: "University domains", description: "Domains the instructor email check recognises as a university (a subdomain counts). Any .edu or .ac.xx address also passes.",
    sentence: "University domains must be a list of at most 5,000 domains, each like example.edu.",
    schema: domainList, default: UNIVERSITY_DOMAINS, min: 0, max: 5000,
  },
  "emailCheck.personalDomains": {
    kind: "domains", label: "Personal-mail domains", description: "Extra exact domains refused as personal addresses. The big providers (Gmail, Outlook, Yahoo and so on, under any ending) are built in.",
    sentence: "Personal-mail domains must be a list of at most 5,000 domains, each like example.com.",
    schema: domainList, default: PERSONAL_DOMAINS, min: 0, max: 5000,
  },
  "emailCheck.studentHosts": {
    kind: "domains", label: "Student and alumni hosts", description: "Exact domains refused because they are student or alumni mail.",
    sentence: "Student and alumni hosts must be a list of at most 5,000 domains, each like mail.example.edu.",
    schema: domainList, default: STUDENT_HOST_DOMAINS, min: 0, max: 5000,
  },
} as const satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTING_DEFS;
export type SettingValue<K extends SettingKey> = (typeof SETTING_DEFS)[K] extends { kind: "number" } ? number : string[];
export type SettingSource = "db" | "env" | "default";
export interface AdminSettingEntry {
  key: SettingKey; label: string; description: string; kind: "number" | "domains";
  value: number | string[]; source: SettingSource; default: number | string[];
  bounds: { min: number; max: number }; updatedBy: string | null; updatedAt: string | null;
}

export const isSettingKey = (raw: string): raw is SettingKey => Object.prototype.hasOwnProperty.call(SETTING_DEFS, raw);

/** Pure. A stored value that no longer validates is ignored (never trusted), then env, then the default. */
export function resolveSetting(def: SettingDef, dbValue: unknown, envRaw: string | undefined): { value: number | string[]; source: SettingSource } {
  if (dbValue !== undefined) {
    const parsed = def.schema.safeParse(dbValue);
    if (parsed.success) return { value: parsed.data, source: "db" };
    logger.warn({ kind: def.kind }, "a stored setting failed validation and was ignored");
  }
  if (def.kind === "number" && "env" in def && envRaw !== undefined) {
    const n = Number(envRaw);
    if (envRaw.trim() !== "" && Number.isFinite(n) && def.schema.safeParse(n).success && (def.envOk?.(n) ?? true)) return { value: n, source: "env" };
  }
  return { value: def.default, source: "default" };
}

const TTL_MS = 30_000;
const cache = new Map<SettingKey, { at: number; value: number | string[] }>();
export function invalidateSettingsCache(): void { cache.clear(); }

async function readRow(key: SettingKey): Promise<unknown> {
  // No error binding: a failed drizzle query's message carries its params. See api-server/CLAUDE.md.
  try {
    const [row] = await db.select({ value: appSettingsTable.value }).from(appSettingsTable).where(eq(appSettingsTable.key, key));
    return row?.value;
  } catch {
    logger.error({ step: "settings-read" }, "settings read failed; using env/default");
    return undefined;
  }
}

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as SettingValue<K>;
  const def = SETTING_DEFS[key] as SettingDef;
  const { value } = resolveSetting(def, await readRow(key), "env" in def && def.env ? process.env[def.env] : undefined);
  cache.set(key, { at: Date.now(), value });
  return value as SettingValue<K>;
}

async function entryFor(key: SettingKey): Promise<AdminSettingEntry> {
  const def = SETTING_DEFS[key] as SettingDef;
  const [row] = await db
    .select({ value: appSettingsTable.value, updatedAt: appSettingsTable.updatedAt, updatedBy: usersTable.email })
    .from(appSettingsTable).leftJoin(usersTable, eq(usersTable.id, appSettingsTable.updatedBy)).where(eq(appSettingsTable.key, key));
  const { value, source } = resolveSetting(def, row?.value, "env" in def && def.env ? process.env[def.env] : undefined);
  return {
    key, label: def.label, description: def.description, kind: def.kind, value, source, default: def.default,
    bounds: { min: def.min, max: def.max },
    updatedBy: source === "db" ? row?.updatedBy ?? null : null, updatedAt: source === "db" && row ? row.updatedAt.toISOString() : null,
  };
}

export async function listSettings(): Promise<AdminSettingEntry[]> {
  return Promise.all((Object.keys(SETTING_DEFS) as SettingKey[]).map(entryFor));
}

export async function putSetting(key: SettingKey, value: unknown, userId: string): Promise<{ ok: true; entry: AdminSettingEntry } | { ok: false; error: string }> {
  const def = SETTING_DEFS[key] as SettingDef;
  const parsed = def.schema.safeParse(value);
  if (!parsed.success) return { ok: false, error: def.sentence };
  // updated_by is stamped only when the id is a real users row (one statement, no pre-read).
  await db.execute(sql`
    INSERT INTO app_settings (key, value, updated_by, updated_at)
    VALUES (${key}, ${JSON.stringify(parsed.data)}::jsonb, (SELECT id FROM users WHERE id = ${userId}), now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  invalidateSettingsCache();
  return { ok: true, entry: await entryFor(key) };
}

export async function resetSetting(key: SettingKey): Promise<AdminSettingEntry> {
  await db.delete(appSettingsTable).where(eq(appSettingsTable.key, key));
  invalidateSettingsCache();
  return entryFor(key);
}
