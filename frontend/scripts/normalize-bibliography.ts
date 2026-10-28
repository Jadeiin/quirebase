import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeBibliography } from '../src/lib/bibliography/normalize.ts';
import {
	BibliographyConversionError,
	importFormats,
	MAX_SOURCE_BYTES
} from '../src/lib/bibliography/types.ts';

try {
	const { values, positionals } = parseArgs({
		options: {
			format: { type: 'string', short: 'f', default: 'auto' },
			help: { type: 'boolean', short: 'h' }
		},
		allowPositionals: true
	});
	if (values.help) {
		process.stdout.write(`Usage: bun run bibliography:normalize [--format FORMAT] [FILE|-]

Normalize a bibliography into the JSON body accepted by Quirebase's bibliography import API.
Reads UTF-8 from FILE, or stdin when omitted or '-'. Maximum input: 5 MiB.
Valid records and per-record diagnostics share one envelope; records still need confirmation.

Formats: auto, ${importFormats.map((format) => format.value).join(', ')}
`);
	} else {
		if (positionals.length > 1) throw new Error('Provide one input file or stdin.');
		if (
			values.format !== 'auto' &&
			!importFormats.some((format) => format.value === values.format)
		) {
			throw new Error(`Unsupported bibliography format: ${values.format}`);
		}
		const filename = positionals[0];
		const source = filename && filename !== '-' ? createReadStream(filename) : process.stdin;
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of source) {
			const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			size += buffer.byteLength;
			if (size > MAX_SOURCE_BYTES) throw new BibliographyConversionError('source-too-large');
			chunks.push(buffer);
		}
		let text: string;
		try {
			text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
		} catch {
			throw new BibliographyConversionError('invalid-encoding');
		}
		const result = await normalizeBibliography({
			text,
			format: values.format,
			...(filename && filename !== '-' ? { filename: basename(filename) } : {})
		});
		process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
	}
} catch (reason) {
	process.stderr.write(
		`${JSON.stringify({
			error: {
				code: reason instanceof BibliographyConversionError ? reason.code : 'normalization-failed',
				message: reason instanceof Error ? reason.message : String(reason)
			}
		})}\n`
	);
	process.exitCode = 2;
}
