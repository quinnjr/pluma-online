import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, resetDb, writeCount } from '../../__test__/fake-db';
import {
	cookieJar,
	expectFailure,
	expectRedirect,
	requestEvent,
	user
} from '../../__test__/request';

vi.mock('$lib/server/db', () => import('../../__test__/fake-db'));
vi.mock('$lib/server/password', () => ({ hashPassword: vi.fn(async () => '$argon2id$new') }));

import { actions, load } from './+page.server';
import { AUTH_COOKIE } from '$lib/server/auth';

const fields = {
	email: 'New@Example.org',
	displayName: 'New Person',
	password: 'long enough password'
};

describe('signup', () => {
	beforeEach(resetDb);

	it('sends signed-in visitors home', async () => {
		await expectRedirect(() => load(requestEvent({ role: 'User' })), '/');
		expect(await load(requestEvent())).toEqual({});
	});

	it.each([
		[{ ...fields, email: 'nope' }, /valid email/],
		[{ ...fields, displayName: 'x' }, /at least 2/],
		[{ ...fields, password: 'short' }, /at least 10/]
	])('rejects %o', async (bad, message) => {
		await expectFailure(() => actions.default(requestEvent({ fields: bad })), 400, message);
		expect(writeCount()).toBe(0);
	});

	it('rejects an address that is taken', async () => {
		db.user.findFirst.mockResolvedValue(user('User', { email: 'new@example.org' }));
		await expectFailure(
			() => actions.default(requestEvent({ fields })),
			400,
			/email already exists/
		);
		expect(writeCount()).toBe(0);
	});

	it('creates a disabled account and does not sign it in', async () => {
		db.user.findFirst.mockResolvedValue(null);
		db.user.create.mockResolvedValue(user('User'));
		const cookies = cookieJar();
		expect(await actions.default(requestEvent({ fields, cookies }))).toEqual({
			pending: true,
			email: 'new@example.org',
			displayName: 'New Person'
		});
		expect(db.user.create.mock.calls[0][0].data).toMatchObject({
			email: 'new@example.org',
			role: 'User',
			enabled: false,
			verifiedAt: null
		});
		expect(cookies.written.size).toBe(0);
	});

	it('makes ROOT_EMAIL the Root account and signs it in', async () => {
		db.user.findFirst.mockResolvedValue(null);
		db.user.create.mockResolvedValue(user('Root'));
		const cookies = cookieJar();
		await expectRedirect(
			() =>
				actions.default(
					requestEvent({ fields: { ...fields, email: 'root@pluma.local' }, cookies })
				),
			'/admin'
		);
		expect(db.user.create.mock.calls[0][0].data).toMatchObject({ role: 'Root', enabled: true });
		expect(cookies.written.has(AUTH_COOKIE)).toBe(true);
	});
});
