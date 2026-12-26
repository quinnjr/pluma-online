/**
 * End-to-end check of the built server (`node build/index.js`) over HTTP.
 *
 * The vitest suite calls loads, actions and hooks directly, so it can't see what
 * only exists in a build: CSRF checks, CSP and SRI tags, environment variables
 * read at runtime, and redirects as a browser receives them. Run it against an
 * empty, migrated database:
 *
 *   node --test scripts/smoke.mjs
 *
 * Needs BASE_URL (default http://localhost:3000), ROOT_EMAIL and ROOT_PASSWORD
 * to match the running server.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, test } from 'node:test';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const ROOT = { email: process.env.ROOT_EMAIL, password: process.env.ROOT_PASSWORD };
const NEW_PASSWORD = 'rotated-password-456';

/** A browser as far as the server can tell: keeps cookies, sends Origin on POST. */
class Browser {
	cookies = new Map();

	async #send(path, init = {}) {
		const headers = {
			accept: 'text/html',
			...init.headers,
			cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
		};
		const response = await fetch(new URL(path, BASE), { ...init, headers, redirect: 'manual' });
		for (const line of response.headers.getSetCookie()) {
			const [pair] = line.split(';');
			const name = pair.slice(0, pair.indexOf('='));
			const value = pair.slice(pair.indexOf('=') + 1);
			if (value === '' || /max-age=0/i.test(line)) this.cookies.delete(name);
			else this.cookies.set(name, value);
		}
		return response;
	}

	get(path) {
		return this.#send(path);
	}

	post(path, fields = {}, headers = {}) {
		return this.#send(path, {
			method: 'POST',
			headers: { origin: new URL(BASE).origin, ...headers },
			body: new URLSearchParams(fields)
		});
	}

	/** Submit the way `use:enhance` does; resolves to the parsed action result. */
	async enhanced(path, fields) {
		const response = await this.post(path, fields, {
			accept: 'application/json',
			'x-sveltekit-action': 'true'
		});
		return response.json();
	}

	copy() {
		const other = new Browser();
		other.cookies = new Map(this.cookies);
		return other;
	}
}

function assertRedirect(response, location) {
	assert.equal(response.status, 303);
	assert.equal(response.headers.get('location'), location);
}

const root = new Browser();
const member = { email: 'member@example.org', password: 'member-password-1', displayName: 'Member' };

before(async () => {
	for (let attempt = 0; attempt < 60; attempt++) {
		try {
			if ((await fetch(BASE)).ok) return;
		} catch {
			// not listening yet
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	throw new Error(`No healthy server at ${BASE}`);
});

test('public pages render with security headers and a strict CSP', async () => {
	for (const path of ['/', '/plugins', '/pipelines', '/people', '/publications', '/login', '/signup', '/getting-started']) {
		const response = await new Browser().get(path);
		assert.equal(response.status, 200, path);
		assert.equal(response.headers.get('x-frame-options'), 'DENY');
		const csp = response.headers.get('content-security-policy') ?? '';
		assert.match(csp, /default-src 'self'/);
		assert.match(csp, /script-src 'self' 'nonce-/);
		assert.match(csp, /form-action 'self'/);
		assert.match(csp, /frame-ancestors 'none'/);
	}
	assert.equal((await new Browser().get('/sitemap.xml')).status, 200);
	assert.equal((await new Browser().get('/no-such-page')).status, 404);
});

test('scripts and styles load, and every SRI hash matches its file', async (t) => {
	const html = await (await new Browser().get('/login')).text();
	const tags = html.match(/<(?:script|link)\b[^>]*\b(?:src|href)="[^"]*_app\/[^>]*>/g) ?? [];
	assert.ok(tags.some((tag) => tag.includes('rel="stylesheet"')), 'page links a stylesheet');
	let hashed = 0;
	for (const tag of tags) {
		const [, url] = /(?:src|href)="([^"]+)"/.exec(tag);
		const response = await fetch(new URL(url, `${BASE}/login`));
		assert.equal(response.status, 200, url);
		const integrity = /integrity="(sha384-[^"]+)"/.exec(tag)?.[1];
		if (!integrity) continue;
		const body = Buffer.from(await response.arrayBuffer());
		assert.equal(`sha384-${createHash('sha384').update(body).digest('base64')}`, integrity, url);
		hashed++;
	}
	t.diagnostic(`${tags.length} asset tags, ${hashed} with an integrity hash`);
});

test('admin pages ask for a login', async () => {
	assertRedirect(await new Browser().get('/admin'), '/login?redirectTo=%2Fadmin');
	assertRedirect(
		await new Browser().post('/admin/categories?/create', { name: 'x' }),
		'/login?redirectTo=%2Fadmin%2Fcategories%3F%2Fcreate'
	);
});

test('login rejects other origins and wrong passwords', async () => {
	const browser = new Browser();
	const forged = await browser.post('/login', ROOT, { origin: 'https://evil.example' });
	assert.equal(forged.status, 403);
	const wrong = await browser.post('/login', { ...ROOT, password: 'wrong' });
	assert.equal(wrong.status, 400);
	assert.match(await wrong.text(), /Invalid email or password/);
	assert.ok(!browser.cookies.has('auth_token'));
	const enhanced = await browser.enhanced('/login', { ...ROOT, password: 'wrong' });
	assert.equal(enhanced.type, 'failure');
	assert.equal(enhanced.status, 400);
});

test('the provisioned Root signs in and must change the password', async () => {
	const response = await root.post('/login', { ...ROOT, redirectTo: '/admin' });
	assertRedirect(response, '/admin');
	const cookie = response.headers.getSetCookie().find((line) => line.startsWith('auth_token='));
	assert.match(cookie, /HttpOnly/i);
	assert.match(cookie, /Secure/i);
	assert.match(cookie, /SameSite=Lax/i);
	assert.match(cookie, /Path=\/(;|$)/i);

	assertRedirect(await root.get('/admin'), '/change-password');
	const before = root.copy();
	assertRedirect(
		await root.post('/change-password', {
			currentPassword: ROOT.password,
			newPassword: NEW_PASSWORD,
			confirmPassword: NEW_PASSWORD
		}),
		'/'
	);
	assert.equal((await root.get('/admin')).status, 200);
	// the token from before the change is dead
	assertRedirect(await before.get('/admin'), '/login?redirectTo=%2Fadmin');
});

test('admin form actions write, report errors and redirect', async () => {
	assert.equal((await root.post('/admin/categories?/create', { name: 'Smoke' })).status, 200);
	assert.match(await (await root.get('/admin/categories')).text(), /Smoke/);
	const duplicate = await root.post('/admin/categories?/create', { name: 'Smoke' });
	assert.equal(duplicate.status, 400);
	assert.match(await duplicate.text(), /Category already exists/);

	assert.equal((await root.enhanced('/admin/languages?/create', { name: 'Rust' })).type, 'success');
	const failure = await root.enhanced('/admin/languages?/create', { name: 'Rust' });
	assert.equal(failure.type, 'failure');
	assert.equal(failure.status, 400);
	assert.match(failure.data, /Language already exists/);

	const pipeline = {
		name: 'Smoke pipeline',
		description: 'd',
		githubUrl: 'https://github.com/example/smoke',
		status: 'Completed'
	};
	const created = await root.post('/admin/pipelines/new', pipeline);
	assert.equal(created.status, 303);
	const page = created.headers.get('location');
	assert.match(page, /^\/admin\/pipelines\/\d+$/);
	assert.equal((await root.get(page)).status, 200);
	const removed = await root.enhanced(`${page}?/delete`, {});
	assert.deepEqual(
		{ type: removed.type, status: removed.status, location: removed.location },
		{ type: 'redirect', status: 303, location: '/admin/pipelines' }
	);
	assert.equal((await root.get(page)).status, 404);
});

test('a new member waits for approval, then signs in without admin access', async () => {
	const browser = new Browser();
	const signup = await browser.post('/signup', member);
	assert.equal(signup.status, 200);
	assert.ok(!browser.cookies.has('auth_token'));
	assert.equal((await browser.post('/login', member)).status, 403);

	const users = await (await root.get('/admin/users')).text();
	const id = /action="\?\/verify"[^]*?name="id" value="(\d+)"/.exec(users)?.[1];
	assert.ok(id, 'the pending member is listed');
	assert.equal((await root.post('/admin/users?/verify', { id })).status, 200);

	assertRedirect(await browser.post('/login', member), '/');
	assertRedirect(await browser.get('/admin'), '/');
	assertRedirect(await browser.post('/admin/categories?/create', { name: 'no' }), '/');
	assert.equal((await browser.get('/account/passkeys')).status, 200);
});

test('passkey login uses the configured origin', async () => {
	const response = await new Browser().post('/api/passkeys/login/options');
	assert.equal(response.status, 200);
	assert.equal((await response.json()).rpId, new URL(BASE).hostname);
});

test('login never redirects to another site', async () => {
	const browser = new Browser();
	const response = await browser.post('/login', {
		...member,
		redirectTo: 'https://evil.example/'
	});
	assertRedirect(response, '/');
	assertRedirect(await browser.get('/login?redirectTo=%2F%2Fevil.example'), '/');
});

test('logout ends the session', async () => {
	assertRedirect(await root.post('/logout'), '/');
	assert.ok(!root.cookies.has('auth_token'));
	assertRedirect(await root.get('/admin'), '/login?redirectTo=%2Fadmin');
});
