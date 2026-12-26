// Stub for `$app/env/private` during vitest runs. Mirrors the variables declared
// in `src/env.ts`; vitest.config.ts sets the values the suite relies on.
export const JWT_SECRET = process.env.JWT_SECRET;
export const ROOT_EMAIL = process.env.ROOT_EMAIL;
export const ROOT_PASSWORD = process.env.ROOT_PASSWORD;
export const ORIGIN = process.env.ORIGIN;
export const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN;
