import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Actions } from '@sveltejs/kit';
import { db, resetDb, writeCount } from '../../__test__/fake-db';
import {
	expectFailure,
	expectHttpError,
	expectRedirect,
	requestEvent,
	user,
	type Role
} from '../../__test__/request';

vi.mock('$lib/server/db', () => import('../../__test__/fake-db'));

import { load as layoutLoad } from './+layout.server';
import * as categories from './categories/+page.server';
import * as languages from './languages/+page.server';
import * as people from './people/+page.server';
import * as person from './people/[id]/+page.server';
import * as newPerson from './people/new/+page.server';
import * as pipelines from './pipelines/+page.server';
import * as pipeline from './pipelines/[id]/+page.server';
import * as newPipeline from './pipelines/new/+page.server';
import * as plugins from './plugins/+page.server';
import * as plugin from './plugins/[id]/+page.server';
import * as newPlugin from './plugins/new/+page.server';
import * as publications from './publications/+page.server';
import * as publication from './publications/[id]/+page.server';
import * as newPublication from './publications/new/+page.server';
import * as users from './users/+page.server';

const github = 'https://github.com/example/thing';
const forms = {
	plugin: { name: 'P', description: 'D', githubUrl: github, categoryId: '1', languageId: '2' },
	pipeline: { name: 'P', description: 'D', githubUrl: github, status: 'Completed' },
	publication: { authors: 'A', title: 'T', venue: 'V', year: '2024' },
	person: { name: 'N', role: 'R', kind: 'Contributor' }
};

const contentPages: [string, { actions: Actions }][] = [
	['categories', categories],
	['languages', languages],
	['people', people],
	['people/[id]', person],
	['people/new', newPerson],
	['pipelines', pipelines],
	['pipelines/[id]', pipeline],
	['pipelines/new', newPipeline],
	['plugins', plugins],
	['plugins/[id]', plugin],
	['plugins/new', newPlugin],
	['publications', publications],
	['publications/[id]', publication],
	['publications/new', newPublication]
];

const everyAction = contentPages.flatMap(([page, { actions }]) =>
	Object.entries(actions).map(([name, action]) => ({ page, name, action }))
);

beforeEach(resetDb);

describe('admin layout', () => {
	it('sends signed-out visitors to the login page', async () => {
		await expectRedirect(() => layoutLoad(requestEvent()), '/login?redirectTo=/admin');
	});

	it('reports what each role may manage', async () => {
		for (const model of ['user', 'publication', 'person'] as const) {
			db[model].count.mockResolvedValue(4);
		}
		const load = (role: Role) =>
			layoutLoad({
				...(requestEvent({ role }) as object),
				parent: async () => ({ stats: { pluginCount: 1, pipelineCount: 2 } })
			} as never);

		expect(await load('Admin')).toMatchObject({
			counts: { pendingUsers: 4, plugins: 1, pipelines: 2, publications: 4, people: 4 },
			can: { managePlugins: true, verifyUsers: true, promoteUsers: false }
		});
		expect(await load('Root')).toMatchObject({ can: { managePlugins: true, promoteUsers: true } });
	});
});

describe('guards on content pages', () => {
	it('covers every action', () => {
		expect(everyAction).toHaveLength(22);
	});

	it.each(everyAction)('$page?/$name refuses anyone but an admin', async ({ action }) => {
		for (const role of [null, 'Guest', 'User'] as const) {
			await expectHttpError(
				() => action(requestEvent({ role, fields: { id: '1', name: 'x' }, params: { id: '1' } })),
				403
			);
		}
		expect(writeCount()).toBe(0);
	});

	it.each([
		['people/new', newPerson.load],
		['pipelines/new', newPipeline.load],
		['plugins/new', newPlugin.load],
		['publications/new', newPublication.load]
	])('%s form is closed to ordinary users', async (_page, load) => {
		await expectHttpError(() => load(requestEvent({ role: 'User' })), 403);
	});
});

describe('create, update and delete', () => {
	const pages = [
		{ path: 'plugins', create: newPlugin, edit: plugin, list: plugins, model: db.plugin, fields: forms.plugin },
		{ path: 'pipelines', create: newPipeline, edit: pipeline, list: pipelines, model: db.pipeline, fields: forms.pipeline },
		{ path: 'publications', create: newPublication, edit: publication, list: publications, model: db.publication, fields: forms.publication },
		{ path: 'people', create: newPerson, edit: person, list: people, model: db.person, fields: forms.person }
	];

	it.each(pages)('$path: a new row redirects to its own page', async ({ path, create, model, fields }) => {
		model.create.mockResolvedValue({ id: 42 });
		await expectRedirect(
			() => create.actions.default(requestEvent({ role: 'Admin', fields })),
			`/admin/${path}/42`
		);
		expect(model.create.mock.calls[0][0].data).toMatchObject(
			Object.fromEntries(Object.keys(fields).map((key) => [key, expect.anything()]))
		);
	});

	it.each(pages)('$path: a clash comes back as a form error', async ({ create, model, fields }) => {
		model.create.mockRejectedValue(new Error('unique constraint'));
		await expectFailure(
			() => create.actions.default(requestEvent({ role: 'Admin', fields })),
			400,
			/already exists/
		);
	});

	it.each(pages)('$path: missing fields come back as a form error', async ({ create, edit }) => {
		const event = () => requestEvent({ role: 'Admin', fields: {}, params: { id: '5' } });
		await expectFailure(() => create.actions.default(event()), 400, /required/);
		await expectFailure(() => edit.actions.update(event()), 400, /required/);
		expect(writeCount()).toBe(0);
	});

	it.each(pages)('$path: update saves the row in the URL', async ({ edit, model, fields }) => {
		const event = () => requestEvent({ role: 'Admin', fields, params: { id: '5' } });
		expect(await edit.actions.update(event())).toEqual({ ok: true });
		expect(model.update.mock.calls[0][0].where).toEqual({ id: 5 });

		model.update.mockRejectedValue(new Error('unique constraint'));
		await expectFailure(() => edit.actions.update(event()), 400, /Update failed/);
	});

	it.each(pages)('$path: delete works from both pages', async ({ path, edit, list, model }) => {
		await expectRedirect(
			() => edit.actions.delete(requestEvent({ role: 'Admin', params: { id: '5' } })),
			`/admin/${path}`
		);
		expect(
			await list.actions.delete(requestEvent({ role: 'Admin', fields: { id: '6' } }))
		).toEqual({ ok: true });
		expect(model.delete.mock.calls).toEqual([[{ where: { id: 5 } }], [{ where: { id: 6 } }]]);

		await expectFailure(
			() => list.actions.delete(requestEvent({ role: 'Admin', fields: { id: 'x' } })),
			400,
			/Bad id/
		);
	});

	it.each(pages)('$path: an unknown id is a 404', async ({ edit, model }) => {
		model.findUnique.mockResolvedValue(null);
		await expectHttpError(
			() => edit.load(requestEvent({ role: 'Admin', params: { id: '999' } })),
			404
		);
	});
});

describe.each([
	{ path: 'categories', page: categories, model: db.category },
	{ path: 'languages', page: languages, model: db.language }
])('$path', ({ page, model }) => {
	const act = (name: string, fields: Record<string, string>) => () =>
		page.actions[name](requestEvent({ role: 'Admin', fields }));

	it('creates, renames and deletes', async () => {
		db.plugin.count.mockResolvedValue(0);
		expect(await act('create', { name: ' New ' })()).toEqual({ ok: true });
		expect(await act('rename', { id: '3', name: 'Other' })()).toEqual({ ok: true });
		expect(await act('delete', { id: '3' })()).toEqual({ ok: true });
		expect(model.create).toHaveBeenCalledWith({ data: { name: 'New' } });
		expect(model.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { name: 'Other' } });
		expect(model.delete).toHaveBeenCalledWith({ where: { id: 3 } });
	});

	it('reports bad input, clashes and rows in use', async () => {
		await expectFailure(act('create', { name: ' ' }), 400, /Name required/);
		await expectFailure(act('rename', { id: '3', name: '' }), 400, /required/);
		model.create.mockRejectedValue(new Error('unique constraint'));
		await expectFailure(act('create', { name: 'Dup' }), 400, /already exists/);
		db.plugin.count.mockResolvedValue(2);
		await expectFailure(act('delete', { id: '3' }), 400, /in use by 2/);
		expect(model.delete).not.toHaveBeenCalled();
	});
});

describe('users', () => {
	const act = (name: string, role: Role | null, id = '20') => () =>
		users.actions[name](requestEvent({ role, fields: { id } }));
	const names = Object.keys(users.actions);

	it('needs a login, then an admin', async () => {
		await expectHttpError(() => users.load(requestEvent()), 401);
		await expectHttpError(() => users.load(requestEvent({ role: 'User' })), 403);
		db.user.findMany.mockResolvedValue([]);
		expect(await users.load(requestEvent({ role: 'Admin' }))).toEqual({
			users: [],
			currentUserId: 7
		});
	});

	it.each(names)('%s refuses signed-out visitors', async (name) => {
		await expectHttpError(act(name, null), 401);
		expect(writeCount()).toBe(0);
	});

	it.each(['verify', 'disable'])('%s is refused to ordinary users', async (name) => {
		db.user.findUnique.mockResolvedValue(user('User', { id: 20, enabled: false }));
		await expectFailure(act(name, 'User'), 403, /cannot/);
		expect(writeCount()).toBe(0);
	});

	it.each(['promote', 'demote'])('%s is for Root only', async (name) => {
		await expectHttpError(act(name, 'User'), 403);
		await expectHttpError(act(name, 'Admin'), 403);
		expect(writeCount()).toBe(0);
	});

	it('an admin verifies a pending user, which ends that user\'s old sessions', async () => {
		db.user.findUnique.mockResolvedValue(user('User', { id: 20, enabled: false }));
		expect(await act('verify', 'Admin')()).toEqual({ ok: true, id: 20, verified: true });
		expect(db.user.update.mock.calls[0][0]).toMatchObject({
			where: { id: 20 },
			data: { enabled: true, verifiedById: 7, tokenVersion: { increment: 1 } }
		});
	});

	it('an admin cannot verify another admin', async () => {
		db.user.findUnique.mockResolvedValue(user('Admin', { id: 20, enabled: false }));
		await expectFailure(act('verify', 'Admin'), 403, /cannot verify/);
	});

	it('nobody disables themselves or Root', async () => {
		await expectFailure(act('disable', 'Root', '7'), 400, /your own account/);
		db.user.findUnique.mockResolvedValue(user('Root', { id: 20 }));
		await expectFailure(act('disable', 'Root'), 403, /Root accounts/);
		expect(writeCount()).toBe(0);
	});

	it('Root promotes and demotes', async () => {
		db.user.findUnique.mockResolvedValue(user('User', { id: 20 }));
		expect(await act('promote', 'Root')()).toMatchObject({ ok: true, promoted: true });
		await expectFailure(act('demote', 'Root'), 400, /not an Admin/);
		db.user.findUnique.mockResolvedValue(user('Admin', { id: 20 }));
		expect(await act('demote', 'Root')()).toMatchObject({ ok: true, demoted: true });
		expect(db.user.update.mock.calls.map(([args]) => args.data.role)).toEqual(['Admin', 'User']);
	});

	it('an unknown user is a 404', async () => {
		db.user.findUnique.mockResolvedValue(null);
		await expectHttpError(act('verify', 'Root'), 404);
	});
});
