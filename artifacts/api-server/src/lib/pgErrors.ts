/** Postgres 23505, whether drizzle left the code on the error or on its `cause`. */
export const isUniqueViolation = (e: unknown): boolean => {
  const x = e as { code?: string; cause?: { code?: string } } | null;
  return x?.code === "23505" || x?.cause?.code === "23505";
};
