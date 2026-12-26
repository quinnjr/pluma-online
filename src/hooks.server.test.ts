import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Handle } from '@sveltejs/kit/hooks';
import { db, resetDb } from './__test__/fake-db';
import { cookieJar, expectRedirect, user, type Role } from './__test__/request';

vi.mock('$lib/server/db', () => import('./__test__/fake-db'));
vi.mock('$lib/server/root-user', () => ({ ensureRootUser: vi.fn(async () => {}) }));

import { handle } from './hooks.server';
import { AUTH_COOKIE, issueAuthCookie } from '$lib/server/auth';

// `sequence()` reads the current request from SvelteKit's async-local store,
// which the framework fills in before it calls `handle`. Do the same here so
// the real sequence runs, not a stand-in.
type RequestStore = {
	event: unknown;
	state: { tracing: { record_span: (span: { fn: (current: unknown) => unknown }) => unknown } };
};
const { with_request_store } = await vi.importActual<{
	with_request_store: <T>(store: RequestStore, run: () => T) => T;
}>('@sveltejs/kit/internal/server');

const resolve = vi.fn(async () => new Response('page', { headers: { server: 'leaky' } }));

type Jar = ReturnType<typeof cookieJar>;
type Locals = Partial<Parameters<Handle>[0]['event']['locals']>;

async function visit(path: string, cookies: Jar = cookieJar()) {
	const locals: Locals = {};
	const url = new URL(path, 'https://pluma.example');
	const event = { url, request: new Request(url), cookies, locals };
	const store: RequestStore = {
		event,
		state: { tracing: { record_span: ({ fn }) => fn({}) } }
	};
	const response = await with_request_store(store, () =>
		handle({ event, resolve } as unknown as Parameters<Handle>[0])
	);
	return { response, locals, cookies };
}

/** Jar holding a genuine auth token for this account, which the DB also returns. */
async function signedIn(role: Role, overrides: Record<string, unknown> = {}) {
	const account = user(role, overrides);
	const cookies = cookieJar();
	await issueAuthCookie(cookies as never, account);
	db.user.findUnique.mockResolvedValue(account);
	return cookies;
}

describe('handle', () => {
	beforeEach(() => {
		resetDb();
		resolve.mockClear();
	});

	describe('signed-out visitors', () => {
		it('can open public pages and get an anonymous ability', async () => {
			const { response, locals } = await visit('/plugins');
			expect(response.status).toBe(200);
			expect(locals.user).toBeNull();
			expect(locals.ability?.can('read', 'Plugin')).toBe(true);
			expect(locals.ability?.can('create', 'Plugin')).toBe(false);
			expect(db.user.findUnique).not.toHaveBeenCalled();
		});

		it.each([
			['/admin', '/login?redirectTo=%2Fadmin'],
			['/admin/users', '/login?redirectTo=%2Fadmin%2Fusers'],
			['/admin/plugins?q=a&page=2', '/login?redirectTo=%2Fadmin%2Fplugins%3Fq%3Da%26page%3D2']
		])('are sent from %s to the login page', async (path, location) => {
			await expectRedirect(() => visit(path), location);
			expect(resolve).not.toHaveBeenCalled();
		});
	});

	describe('admin guard', () => {
		it.each<Role>(['Root', 'Admin'])('lets %s through', async (role) => {
			const { response, locals } = await visit('/admin/users', await signedIn(role));
			expect(response.status).toBe(200);
			expect(locals.user?.role).toBe(role);
			expect(locals.ability?.can('manage', 'Plugin')).toBe(true);
		});

		it.each<Role>(['User', 'Guest'])('sends %s home', async (role) => {
			const cookies = await signedIn(role);
			await expectRedirect(() => visit('/admin', cookies), '/');
			expect(resolve).not.toHaveBeenCalled();
		});

		const login = '/login?redirectTo=%2Fadmin';

		it('rejects a forged token', async () => {
			db.user.findUnique.mockResolvedValue(user('Root'));
			await expectRedirect(() => visit('/admin', cookieJar({ [AUTH_COOKIE]: 'a.b.c' })), login);
			expect(db.user.findUnique).not.toHaveBeenCalled();
		});

		it('rejects a token whose tokenVersion was bumped', async () => {
			const cookies = await signedIn('Root');
			db.user.findUnique.mockResolvedValue(user('Root', { tokenVersion: 4 }));
			await expectRedirect(() => visit('/admin', cookies), login);
		});

		it('rejects a disabled account', async () => {
			const cookies = await signedIn('Admin', { enabled: false });
			await expectRedirect(() => visit('/admin', cookies), login);
		});

		it('rejects a deleted account', async () => {
			const cookies = await signedIn('Admin');
			db.user.findUnique.mockResolvedValue(null);
			await expectRedirect(() => visit('/admin', cookies), login);
		});
	});

	describe('forced password change', () => {
		it.each(['/', '/admin', '/plugins'])('redirects %s to /change-password', async (path) => {
			const cookies = await signedIn('Root', { mustChangePassword: true });
			await expectRedirect(() => visit(path, cookies), '/change-password');
		});

		it.each(['/change-password', '/logout'])('leaves %s reachable', async (path) => {
			const cookies = await signedIn('Root', { mustChangePassword: true });
			expect((await visit(path, cookies)).response.status).toBe(200);
		});
	});

	describe('editor session cookie', () => {
		it('is issued on the first visit', async () => {
			const { cookies, locals } = await visit('/');
			const issued = cookies.written.get('pluma_editor_session');
			expect(issued?.value).toMatch(/^[0-9a-f-]{36}$/);
			expect(issued?.options).toEqual({
				path: '/',
				httpOnly: true,
				sameSite: 'lax',
				secure: true,
				maxAge: 60 * 60 * 24 * 30
			});
			expect(locals.editorSession).toBe(issued?.value);
		});

		it('is kept on later visits', async () => {
			const { cookies, locals } = await visit('/', cookieJar({ pluma_editor_session: 'kept' }));
			expect(locals.editorSession).toBe('kept');
			expect(cookies.written.size).toBe(0);
		});
	});

	it('adds the security headers and drops the server banner', async () => {
		const { headers } = (await visit('/')).response;
		expect(headers.get('x-frame-options')).toBe('DENY');
		expect(headers.get('x-content-type-options')).toBe('nosniff');
		expect(headers.get('strict-transport-security')).toMatch(/max-age=63072000/);
		expect(headers.get('cross-origin-opener-policy')).toBe('same-origin');
		expect(headers.get('permissions-policy')).toMatch(/publickey-credentials-get=\(self\)/);
		expect(headers.has('server')).toBe(false);
	});

	it('skips auth for build assets', async () => {
		const { cookies, locals } = await visit('/_app/immutable/x.js', await signedIn('Root'));
		expect(db.user.findUnique).not.toHaveBeenCalled();
		expect(locals.user).toBeUndefined();
		expect(cookies.written.has('pluma_editor_session')).toBe(false);
	});
});
