import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { exportBibliography } from '../src/lib/bibliography/export.ts';
import {
	bibliographyExportFormats,
	BibliographyExportError,
	MAX_EXPORT_BYTES,
	type ExportEnvelope,
	type ExportWriterOptions
} from '../src/lib/bibliography/export-types.ts';

try {
	const { values, positionals } = parseArgs({
		options: {
			format: { type: 'string', short: 'f', default: 'biblatex' },
			encoding: { type: 'string' },
			'preserve-case': { type: 'boolean' },
			compact: { type: 'boolean' },
			'line-ending': { type: 'string' },
			'exclude-bibtex-field': { type: 'string', multiple: true },
			indent: { type: 'string' },
			'field-order': { type: 'string' },
			help: { type: 'boolean', short: 'h' }
		},
		allowPositionals: true
	});
	if (values.help) {
		process.stdout.write(`Usage: bun run bibliography:export [OPTIONS] [FILE|-]

Serialize Quirebase's bibliography export envelope. Reads UTF-8 JSON from FILE or stdin.
The server owns record selection, citation keys, sorting and metadata filtering.
Maximum input/output: 32 MiB; maximum records: 10,000. Export larger libraries in batches.
File text is written to stdout; conversion diagnostics are JSON lines on stderr.

--format, -f FORMAT      ${bibliographyExportFormats.map((format) => format.value).join(', ')}
--encoding ENCODING      unicode (default) or latex, for BibTeX-family formats
--preserve-case          Protect the entire BibTeX-family title from case changes
--compact                Compact JSON instead of pretty printing
--line-ending ENDING     lf (default) or crlf
--exclude-bibtex-field F Exclude a native BibTeX field; may be repeated
--indent STYLE           tab (default), two-spaces or four-spaces
--field-order ORDER      source (default) or alphabetical
`);
	} else {
		if (positionals.length > 1)
			throw new BibliographyExportError('invalid-options', 'Provide one input file or stdin.');
		const filename = positionals[0];
		const source = filename && filename !== '-' ? createReadStream(filename) : process.stdin;
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of source) {
			const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			size += buffer.byteLength;
			if (size > MAX_EXPORT_BYTES)
				throw new BibliographyExportError(
					'export-too-large',
					'Export at most 32 MiB at a time; use smaller batches.'
				);
			chunks.push(buffer);
		}
		let envelope: ExportEnvelope;
		try {
			envelope = JSON.parse(
				new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
			);
		} catch {
			throw new BibliographyExportError(
				'invalid-envelope',
				'Input must be a UTF-8 JSON export envelope.'
			);
		}
		const result = await exportBibliography(envelope, {
			format: values.format,
			...(values.encoding === undefined ? {} : { encoding: values.encoding }),
			...(values['preserve-case'] === undefined ? {} : { preserveCase: values['preserve-case'] }),
			...(values.compact === undefined ? {} : { prettyPrint: !values.compact }),
			...(values['line-ending'] === undefined ? {} : { lineEnding: values['line-ending'] }),
			...(values['exclude-bibtex-field'] === undefined
				? {}
				: { bibtexExcludedFields: values['exclude-bibtex-field'] }),
			...(values.indent === undefined ? {} : { indent: values.indent }),
			...(values['field-order'] === undefined ? {} : { fieldOrder: values['field-order'] })
		} as ExportWriterOptions);
		for (const diagnostic of result.diagnostics)
			process.stderr.write(`${JSON.stringify(diagnostic)}\n`);
		process.stdout.write(result.text);
	}
} catch (reason) {
	process.stderr.write(
		`${JSON.stringify({ error: { code: reason instanceof BibliographyExportError ? reason.code : 'export-failed', message: reason instanceof Error ? reason.message : String(reason) } })}\n`
	);
	process.exitCode = 2;
}
