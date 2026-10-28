import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('usage: export-csp.ts INDEX_HTML OUTPUT');

const html = readFileSync(input, 'utf8');
const policy = html.match(/<meta\s+http-equiv="content-security-policy"\s+content="([^"]+)"/i)?.[1];
if (!policy) throw new Error(`Frontend build has no Content Security Policy: ${input}`);

// frame-ancestors is omitted from SvelteKit's meta policy because it requires an HTTP header.
writeFileSync(
	output,
	`header {\n\tContent-Security-Policy ${JSON.stringify(`${policy}; frame-ancestors 'none'`)}\n\tmatch header Content-Type text/html*\n\tdefer\n}\n`
);
