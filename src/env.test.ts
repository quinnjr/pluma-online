import { describe, it, expect } from 'vitest';
import { variables } from './env';
import * as stub from './__test__/stubs/env-private';

describe('declared environment variables', () => {
	it('match the stub the rest of the suite runs on', () => {
		expect(Object.keys(variables).sort()).toEqual(Object.keys(stub).sort());
	});

	it.each(Object.entries(variables))('%s passes through, set or not', (_name, { schema }) => {
		expect(schema['~standard'].validate(' value ')).toEqual({ value: ' value ' });
		// The Docker image is built with none of them set.
		expect(schema['~standard'].validate(undefined)).toEqual({ value: undefined });
	});

	it('never reach the browser', () => {
		expect(Object.values(variables).filter((config) => 'public' in config)).toEqual([]);
	});
});
