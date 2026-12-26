import { vi, type Mock } from 'vitest';

/**
 * In-memory stand-in for `$lib/server/db`. Every model method is a bare
 * `vi.fn()`, so a test states exactly what the database answers and can assert
 * what was (or was not) written. Use with:
 *
 *   vi.mock('$lib/server/db', () => import('<path>/__test__/fake-db'));
 */
const MODELS = [
	'user',
	'plugin',
	'pipeline',
	'publication',
	'person',
	'category',
	'language',
	'passkey',
	'webAuthnChallenge'
] as const;
const READS = ['findUnique', 'findFirst', 'findMany', 'count'] as const;
const WRITES = ['create', 'update', 'delete', 'deleteMany'] as const;

type Model = (typeof MODELS)[number];
type Method = (typeof READS)[number] | (typeof WRITES)[number];

export const db = Object.fromEntries(
	MODELS.map((model) => [
		model,
		Object.fromEntries([...READS, ...WRITES].map((method) => [method, vi.fn()]))
	])
) as Record<Model, Record<Method, Mock>>;

export function resetDb(): void {
	for (const model of MODELS) {
		for (const method of [...READS, ...WRITES]) db[model][method].mockReset();
	}
}

/** Number of calls that would have changed a row. */
export function writeCount(): number {
	return MODELS.flatMap((model) => WRITES.map((method) => db[model][method])).reduce(
		(total, fn) => total + fn.mock.calls.length,
		0
	);
}
