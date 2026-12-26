import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import adapter from '@sveltejs/adapter-node';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';

/**
 * Build-time SRI manifest for SvelteKit.
 *
 * SvelteKit injects <link>/<script> tags for its chunks during SSR, so
 * conventional Vite-level SRI plugins (which rewrite build-time HTML) can't
 * reach them. This plugin runs once at the end of the build, walks the client
 * output, and records a SHA-384 for every .js/.css file. The server-side hook
 * (src/lib/server/sri.ts) reads this manifest at startup and injects
 * `integrity` + `crossorigin` attributes via transformPageChunk.
 */
function sriManifest(): Plugin {
	return {
		name: 'pluma-sri-manifest',
		apply: 'build',
		enforce: 'post',
		// SvelteKit builds the server and client, and finishes rewriting their files,
		// in its own `buildApp` hook. The adapter copies them to `build/` in one with
		// `order: 'post'`. This one runs between the two.
		async buildApp() {
			const clientDir = join(process.cwd(), '.svelte-kit', 'output', 'client');
			const serverDir = join(process.cwd(), '.svelte-kit', 'output', 'server');
			if (!existsSync(clientDir) || !existsSync(serverDir)) return;

			const manifest: Record<string, string> = {};
			const walk = (dir: string) => {
				for (const name of readdirSync(dir)) {
					const full = join(dir, name);
					const st = statSync(full);
					if (st.isDirectory()) {
						walk(full);
						continue;
					}
					if (!/\.(js|css)$/.test(name)) continue;
					const rel = '/' + relative(clientDir, full).split(sep).join('/');
					const hash = createHash('sha384').update(readFileSync(full)).digest('base64');
					manifest[rel] = `sha384-${hash}`;
				}
			};
			walk(clientDir);

			// Ship the manifest inside BOTH client and server outputs so the server
			// can read it regardless of adapter packaging choices.
			const json = JSON.stringify(manifest, null, 2);
			writeFileSync(join(clientDir, 'sri-manifest.json'), json);
			writeFileSync(join(serverDir, 'sri-manifest.json'), json);
		}
	};
}

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// SvelteKit 3 dropped the built-in `$lib` in favour of `#lib` subpath imports.
			alias: { $lib: 'src/lib' },

			// Node adapter — produces `build/` with a standalone server consumed by
			// the production Dockerfile. See https://svelte.dev/docs/kit/adapter-node.
			adapter: adapter({
				out: 'build',
				precompress: true,
				envPrefix: ''
			}),

			// Content Security Policy — SvelteKit injects nonces/hashes automatically for
			// its own inline scripts/styles, so we can keep directives strict.
			// See: https://svelte.dev/docs/kit/configuration#csp
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'base-uri': ['self'],
					'object-src': ['none'],
					'frame-ancestors': ['none'],
					'form-action': ['self'],
					'script-src': ['self'],
					// All stylesheets and fonts are self-hosted (Tailwind + Font Awesome +
					// @fontsource), so no third-party origins are permitted here.
					'style-src': ['self'],
					'style-src-elem': ['self'],
					'font-src': ['self'],
					// Portraits still come from biorg.cs.fiu.edu / a WordPress CDN. Allow
					// any https source for images, plus data: for favicons.
					'img-src': ['self', 'data:', 'https:'],
					'connect-src': ['self'],
					'manifest-src': ['self'],
					'worker-src': ['self'],
					'media-src': ['self'],
					'upgrade-insecure-requests': true
				}
			}
		}),
		sriManifest()
	]
});
