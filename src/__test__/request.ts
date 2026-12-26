import { expect } from 'vitest';
import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { defineAbilityFor } from '$lib/abilities';

export type Role = 'Root' | 'Admin' | 'User' | 'Guest';

type SetCookie = { value: string; options: Record<string, unknown> };

/** Cookie jar with the slice of SvelteKit's `Cookies` API the app uses. */
export function cookieJar(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial));
	const written = new Map<string, SetCookie>();
	const deleted = new Map<string, Record<string, unknown>>();
	return {
		get: (name: string) => values.get(name),
		set(name: string, value: string, options: Record<string, unknown>) {
			values.set(name, value);
			written.set(name, { value, options });
		},
		delete(name: string, options: Record<string, unknown>) {
			values.delete(name);
			deleted.set(name, options);
		},
		written,
		deleted
	};
}

export function user(role: Role, overrides: Record<string, unknown> = {}) {
	return {
		id: 7,
		email: `${role.toLowerCase()}@pluma.local`,
		displayName: `${role} account`,
		passwordHash: '$argon2id$stored',
		role,
		enabled: true,
		mustChangePassword: false,
		tokenVersion: 3,
		verifiedAt: null,
		...overrides
	};
}

/** `locals` as `src/hooks.server.ts` leaves them for this role (null = signed out). */
export function localsFor(role: Role | null) {
	const current = role ? user(role) : null;
	return {
		user: current,
		ability: defineAbilityFor(
			current ? { id: current.id, role: current.role, enabled: current.enabled } : null
		),
		editorSession: 'editor-session'
	};
}

type EventInit = {
	path?: string;
	role?: Role | null;
	fields?: Record<string, string>;
	json?: unknown;
	params?: Record<string, string>;
	cookies?: ReturnType<typeof cookieJar>;
};

/**
 * Build the part of a `RequestEvent` that loads, actions and endpoints read.
 * Typed `never` so one helper fits every route's generated event type.
 */
export function requestEvent({
	path = '/',
	role = null,
	fields,
	json,
	params = {},
	cookies = cookieJar()
}: EventInit = {}): never {
	const url = new URL(path, 'http://localhost');
	let init: RequestInit = {};
	if (fields) {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		init = { method: 'POST', body };
	} else if (json !== undefined) {
		init = {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(json)
		};
	}
	return {
		url,
		request: new Request(url, init),
		params,
		cookies,
		locals: localsFor(role)
	} as never;
}

async function caught(run: () => unknown): Promise<unknown> {
	try {
		await run();
	} catch (thrown) {
		return thrown;
	}
	throw new Error('Expected a redirect or an HTTP error, but nothing was thrown.');
}

export async function expectRedirect(run: () => unknown, location: string): Promise<void> {
	const thrown = await caught(run);
	if (!isRedirect(thrown)) throw thrown;
	expect({ status: thrown.status, location: thrown.location }).toEqual({ status: 303, location });
}

export async function expectHttpError(run: () => unknown, status: number): Promise<void> {
	const thrown = await caught(run);
	if (!isHttpError(thrown)) throw thrown;
	expect(thrown.status).toBe(status);
}

export async function expectFailure(
	run: () => unknown,
	status: number,
	error: RegExp
): Promise<Record<string, unknown>> {
	const result = await run();
	if (!isActionFailure(result)) throw new Error('Expected the action to return fail(...).');
	const data = result.data as unknown as Record<string, unknown>;
	expect(result.status).toBe(status);
	expect(data.error).toMatch(error);
	return data;
}
