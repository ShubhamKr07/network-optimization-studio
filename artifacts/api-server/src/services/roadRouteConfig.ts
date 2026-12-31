// RRT — the one place for the road-route constants (spec §8). No daily cap anywhere (T-6): the breaker only paces retries.
export const ROUTE_INTERVAL_MS = 1750;                 // about 34 requests/minute, under the verified 40
export const ROUTE_LOCK_KEY = 7_204_002;               // advisory lock; the Matrix guard uses 7_204_001
export const ROUTE_MAX_ATTEMPTS = 5;
export const ROUTE_RATE_PAUSE_MS = 60_000;
export const ROUTE_FAIL_STREAK = 3;                  // consecutive `failed` outcomes that pause the worker
export const ROUTE_FAIL_PAUSE_MS = 60_000;
export const ROUTE_QUOTA_PAUSE_MS = 900_000;           // doubles per consecutive quota outcome
export const ROUTE_QUOTA_PAUSE_CAP_MS = 3_600_000;
export const ROUTE_REQUEST_TIMEOUT_MS = 20_000;
export const ROUTE_LEADER_RETRY_MS = 30_000;
export const ROUTE_MAX_POINTS = 600;
export const ROUTE_TOLERANCE_DEG = 0.002;              // about 220 m
export const ROUTE_AUTH_PAUSE_MS = 21_600_000;         // 6 h
export const ROUTE_CACHE_BUDGET_BYTES = 1_073_741_824; // 1 GiB soft budget (RT-11)
export const ROUTE_MAX_ENQUEUE = 1500;
export const ORS_DIRECTIONS_DAILY_LIMIT = 2000;        // owner-dashboard figure; shown by the admin tab (RRT-3)
