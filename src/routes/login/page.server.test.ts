import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, resetDb } from '../../__test__/fake-db';
import {
	cookieJar,
	expectFailure,
	expectRedirect,
	requestEvent,
	user
} from '../../__test__/request';

vi.mock('$lib/server/db', () => import('../../__test__/fake-db'));

const { verifyPassword } = vi.hoisted(() => ({ verifyPassword: vi.fn() }));
vi.mock('$lib/server/password', () => ({ verifyPassword }));

import { actions, load } from './+page.server';
import { AUTH_COOKIE } from '$lib/server/auth';
import { verifyAuthToken } from '$lib/server/jwt';

const credentials = { email: ' Admin@Pluma.Local ', password: 'correct horse battery' };

describe('login load', () => {
	it('hands the return path to the form', async () => {
		expect(await load(requestEvent({ path: '/login?redirectTo=%2Fadmin%2Fusers' }))).toEqual({
			redirectTo: '/admin/users'
		});
		expect(await load(requestEvent({ path: '/login' }))).toEqual({ redirectTo: null });
	});

	it('ignores a return path on another site', async () => {
		const path = '/login?redirectTo=https%3A%2F%2Fevil.example%2F';
		expect(await load(requestEvent({ path }))).toEqual({ redirectTo: null });
		await expectRedirect(() => load(requestEvent({ path, role: 'User' })), '/');
	});

	it('sends signed-in visitors on', async () => {
		await expectRedirect(() => load(requestEvent({ path: '/login', role: 'User' })), '/');
		await expectRedirect(
			() => load(requestEvent({ path: '/login?redirectTo=%2Fadmin', role: 'Admin' })),
			'/admin'
		);
	});
});

describe('login action', () => {
	beforeEach(() => {
		resetDb();
		verifyPassword.mockReset();
	});

	it.each([
		{ email: '', password: 'x' },
		{ email: 'a@b.c', password: '' }
	])('needs both fields (%o)', async (fields) => {
		await expectFailure(() => actions.default(requestEvent({ fields })), 400, /email and password/);
		expect(db.user.findUnique).not.toHaveBeenCalled();
	});

	it('gives the same answer for an unknown address and a wrong password', async () => {
		db.user.findUnique.mockResolvedValue(null);
		const unknown = await expectFailure(
			() => actions.default(requestEvent({ fields: credentials })),
			400,
			/Invalid email or password/
		);

		db.user.findUnique.mockResolvedValue(user('Admin'));
		verifyPassword.mockResolvedValue(false);
		const cookies = cookieJar();
		const wrong = await expectFailure(
			() => actions.default(requestEvent({ fields: credentials, cookies })),
			400,
			/Invalid email or password/
		);

		expect(wrong).toEqual(unknown);
		expect(cookies.written.size).toBe(0);
	});

	it('keeps an unverified account out', async () => {
		db.user.findUnique.mockResolvedValue(user('User', { enabled: false }));
		verifyPassword.mockResolvedValue(true);
		const cookies = cookieJar();
		await expectFailure(
			() => actions.default(requestEvent({ fields: credentials, cookies })),
			403,
			/pending verification/
		);
		expect(cookies.written.size).toBe(0);
	});

	it('signs the account in with a valid, http-only token', async () => {
		db.user.findUnique.mockResolvedValue(user('Admin'));
		verifyPassword.mockResolvedValue(true);
		const cookies = cookieJar();
		await expectRedirect(
			() => actions.default(requestEvent({ fields: credentials, cookies })),
			'/'
		);

		expect(db.user.findUnique).toHaveBeenCalledWith({ where: { email: 'admin@pluma.local' } });
		const issued = cookies.written.get(AUTH_COOKIE);
		expect(issued?.options).toMatchObject({
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			maxAge: 60 * 60 * 24 * 30
		});
		expect(await verifyAuthToken(issued?.value ?? '')).toMatchObject({
			sub: '7',
			email: 'admin@pluma.local',
			role: 'Admin',
			tv: 3
		});
	});

	it('stays on this site after signing in', async () => {
		db.user.findUnique.mockResolvedValue(user('Admin'));
		verifyPassword.mockResolvedValue(true);
		for (const redirectTo of ['https://evil.example/', '//evil.example', '/\\evil.example']) {
			await expectRedirect(
				() => actions.default(requestEvent({ fields: { ...credentials, redirectTo } })),
				'/'
			);
		}
	});

	it('returns to the page that asked for the login', async () => {
		db.user.findUnique.mockResolvedValue(user('Admin'));
		verifyPassword.mockResolvedValue(true);
		await expectRedirect(
			() =>
				actions.default(requestEvent({ fields: { ...credentials, redirectTo: '/admin?tab=1' } })),
			'/admin?tab=1'
		);
		await expectRedirect(
			() =>
				actions.default(
					requestEvent({ path: '/login?redirectTo=%2Fadmin%2Fusers', fields: credentials })
				),
			'/admin/users'
		);
	});
});
