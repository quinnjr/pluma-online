import { describe, it, expect, vi } from 'vitest';
import { cookieJar, expectRedirect, requestEvent } from '../../__test__/request';

vi.mock('$lib/server/db', () => import('../../__test__/fake-db'));

import { GET, POST } from './+server';
import { AUTH_COOKIE } from '$lib/server/auth';

describe('logout', () => {
	it.each([
		['POST', POST],
		['GET', GET]
	])('%s clears the auth cookie and goes home', async (_method, handler) => {
		const cookies = cookieJar({ [AUTH_COOKIE]: 'token' });
		await expectRedirect(() => handler(requestEvent({ path: '/logout', cookies })), '/');
		expect(cookies.get(AUTH_COOKIE)).toBeUndefined();
		expect(cookies.deleted.get(AUTH_COOKIE)).toEqual({ path: '/' });
	});
});
