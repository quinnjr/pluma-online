import { defineEnvVars } from '@sveltejs/kit/env';

// Every environment variable the app reads has to be declared here before it can
// be imported from `$app/env/private`. An undeclared one is not an error at the
// deprecated `$env/dynamic/private`: it is just missing.
//
// All of them are optional at this level. The Docker image is built without any
// of them, and src/lib/server/env.ts decides what a missing value means.
const optional = (value: string | undefined) => value;

export const variables = defineEnvVars({
	JWT_SECRET: { schema: optional, description: 'HS256 secret for signing auth JWTs.' },
	ROOT_EMAIL: { schema: optional, description: 'Address of the auto-provisioned Root account.' },
	ROOT_PASSWORD: { schema: optional, description: "The Root account's first password." },
	ORIGIN: { schema: optional, description: 'Public origin of the site (WebAuthn, CSRF).' },
	// Only server code reads it, so it stays private despite its name.
	PUBLIC_ORIGIN: { schema: optional, description: 'Overrides ORIGIN for WebAuthn.' }
});
