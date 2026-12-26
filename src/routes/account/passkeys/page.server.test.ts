import { describe, it, expect, vi, beforeEach } from 'vitest';
import { db, resetDb, writeCount } from '../../../__test__/fake-db';
import { expectHttpError, expectRedirect, requestEvent } from '../../../__test__/request';

vi.mock('$lib/server/db', () => import('../../../__test__/fake-db'));

import { load } from './+page.server';
import { load as changePasswordLoad } from '../../change-password/+page.server';
import { POST as editEvent } from '../../api/events/pipeline-edit/+server';
import { POST as deletePasskey } from '../../api/passkeys/delete/+server';
import { POST as loginOptions } from '../../api/passkeys/login/options/+server';
import { POST as registerOptions } from '../../api/passkeys/register/options/+server';
import { POST as registerVerify } from '../../api/passkeys/register/verify/+server';

beforeEach(resetDb);

describe('account pages', () => {
	it('send signed-out visitors to the login page', async () => {
		await expectRedirect(() => load(requestEvent()), '/login?redirectTo=/account/passkeys');
		await expectRedirect(
			() => changePasswordLoad(requestEvent()),
			'/login?redirectTo=%2Fchange-password'
		);
	});

	it('only list the passkeys of the signed-in account', async () => {
		db.passkey.findMany.mockResolvedValue([]);
		expect(await load(requestEvent({ role: 'User' }))).toEqual({ passkeys: [] });
		expect(db.passkey.findMany.mock.calls[0][0].where).toEqual({ userId: 7 });
	});
});

describe('account endpoints', () => {
	it.each([
		['events/pipeline-edit', editEvent],
		['passkeys/delete', deletePasskey],
		['passkeys/register/options', registerOptions],
		['passkeys/register/verify', registerVerify]
	])('%s needs a login', async (_path, handler) => {
		await expectHttpError(() => handler(requestEvent({ json: { id: 'x' } })), 401);
		expect(writeCount()).toBe(0);
	});

	it('delete a passkey only for its owner', async () => {
		const remove = () => deletePasskey(requestEvent({ role: 'User', json: { id: 'cred' } }));
		db.passkey.findUnique.mockResolvedValue({ id: 'cred', userId: 8 });
		await expectHttpError(remove, 404);
		expect(writeCount()).toBe(0);

		db.passkey.findUnique.mockResolvedValue({ id: 'cred', userId: 7 });
		expect(await (await remove()).json()).toEqual({ ok: true });
		expect(db.passkey.delete).toHaveBeenCalledWith({ where: { id: 'cred' } });
	});

	it('passkey login options name this site as the relying party', async () => {
		const response = await loginOptions(requestEvent());
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ rpId: 'localhost', allowCredentials: [] });
	});
});
