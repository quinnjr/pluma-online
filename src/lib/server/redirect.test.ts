import { describe, it, expect } from 'vitest';
import { redirect } from '@sveltejs/kit';
import { localPath } from './redirect';

describe('localPath', () => {
	it.each(['/', '/admin', '/admin/plugins?q=a&page=2', '/plugins#top'])('keeps %s', (path) => {
		expect(localPath(path)).toBe(path);
	});

	it.each([
		'https://evil.example/',
		'//evil.example',
		'/\\evil.example',
		'\\\\evil.example',
		'/.//evil.example',
		'/\t/evil.example',
		'javascript:alert(1)',
		'https://',
		'',
		null,
		undefined
	])('drops %s', (target) => {
		expect(localPath(target)).toBeNull();
	});

	it('only returns what redirect() accepts', () => {
		for (const path of ['admin', '/admin/../login', '/caf\u00e9']) {
			const local = localPath(path);
			expect(() => redirect(303, local ?? 'https://missing.example')).toThrow(
				expect.objectContaining({ status: 303, location: local })
			);
		}
	});
});
