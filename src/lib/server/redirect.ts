// `.invalid` can never be registered, so nothing real resolves to this origin.
const BASE = 'https://pluma.invalid';

/**
 * Reduce a caller-supplied return address to a path on this site, or null if it
 * leads anywhere else. `redirectTo` comes from the query string, so without this
 * a crafted login link could send someone to another site after they sign in.
 * SvelteKit's `redirect()` throws on external addresses.
 */
export function localPath(target: string | null | undefined): string | null {
	if (!target) return null;
	let url: URL;
	try {
		url = new URL(target, BASE);
	} catch {
		return null;
	}
	// A path that itself starts with `//` would be read as another host.
	if (url.origin !== BASE || url.pathname.startsWith('//')) return null;
	return url.pathname + url.search + url.hash;
}
