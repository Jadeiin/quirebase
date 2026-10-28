/* eslint-disable lingui/no-unlocalized-strings -- Conversion diagnostics are serialized API/CLI data; the UI localizes error codes without importing a UI runtime into the converter. */
import { plugins } from '@citation-js/core';
import { bibtexEntriesToCsl } from './bibtex-reader.ts';
import schemaTypes from './schema-types.json' with { type: 'json' };
import { plainCslText, refworksToCsl } from './tagged-reader.ts';
import {
	BibliographyConversionError,
	MAX_DIAGNOSTICS,
	MAX_NORMALIZED_BYTES,
	MAX_RECORDS,
	MAX_SOURCE_BYTES,
	importFormats,
	type ImportFormat,
	type NormalizationInput,
	type NormalizedBibliography
} from './types.ts';

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): value is ObjectValue =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const sourceId = (value: unknown): string | null => {
	const id = typeof value === 'string' || typeof value === 'number' ? String(value) : null;
	return id && id.length <= 1024 ? id : null;
};
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

async function loadFormat(format: ImportFormat) {
	switch (format) {
		case 'bibtex':
		case 'bibtxt':
			await import('@citation-js/plugin-bibtex');
			break;
		case 'ris':
			await import('@citation-js/plugin-ris');
			break;
		case 'bibjson':
			await import('@citation-js/plugin-bibjson');
			break;
		case 'cff':
			await import('@citation-js/plugin-cff');
			break;
		case 'endnote':
			await import('@citation-js/plugin-enw');
			break;
		case 'hayagriva':
			await import('@citation-js/plugin-hayagriva');
			break;
		case 'refer':
			await import('@citation-js/plugin-refer');
			break;
		case 'refworks':
			await import('@citation-js/plugin-refworks');
			break;
		case 'yaml':
			await import('@citation-js/plugin-yaml');
	}
	if (format === 'zenodo') await import('@citation-js/plugin-zenodo');
}

function identifyObject(value: unknown): ImportFormat {
	const entries = (Array.isArray(value) ? value : [value]).filter(object);
	const votes = new Set<ImportFormat>();
	for (const entry of entries) {
		if ('cff-version' in entry) {
			votes.add('cff');
			continue;
		}
		if ('upload_type' in entry) {
			votes.add('zenodo');
			continue;
		}
		if ('records' in entry && Array.isArray(entry.records)) {
			votes.add('bibjson');
			continue;
		}
		if (typeof entry.type !== 'string') continue;
		if (schemaTypes.commonmeta.includes(entry.type)) {
			votes.add('commonmeta');
			continue;
		}
		if (!schemaTypes.csl.includes(entry.type)) continue;
		const bibjsonNames = ['author', 'editor'].some(
			(role) =>
				Array.isArray(entry[role]) &&
				entry[role].some(
					(name) => object(name) && ('name' in name || 'lastname' in name || 'lastName' in name)
				)
		);
		votes.add(bibjsonNames ? 'bibjson' : 'csl-json');
	}
	if (votes.size !== 1) throw new BibliographyConversionError('unrecognized-format');
	return [...votes][0];
}

function identifyText(text: string, filename?: string): ImportFormat {
	// Container formats take precedence over citation examples embedded in their
	// abstracts, messages and other multiline strings.
	if (/^\s*\[[^\]{}]+\]\s*\n\s*\w+\s*:/.test(text)) return 'bibtxt';
	if (/^[{[]/.test(text)) return identifyObject(JSON.parse(text));
	const yamlStart = /^(?:#[^\n]*\n)*\s*(?:-\s*)?[\w-]+:\s/.test(text);
	if (filename?.toLowerCase().endsWith('.cff') || (yamlStart && /^cff-version:/m.test(text)))
		return 'cff';
	if (/\.ya?ml$/i.test(filename ?? '') || yamlStart) return 'yaml';
	if (/^TY {2}- /m.test(text)) return 'ris';
	if (/^%0\s/m.test(text)) return 'endnote';
	if (/^RT /m.test(text)) return 'refworks';
	if (/^%[A-Z]\s/m.test(text)) return 'refer';
	if (/^\s*@\s*[a-z]+\s*[{(]/im.test(text)) return 'bibtex';
	throw new BibliographyConversionError('unrecognized-format');
}

// Isolate entries without interpreting their fields. Only an unclosed, invalid
// entry is eligible for line-boundary recovery; quoted/braced examples and
// comments in valid entries must never become additional records.
type TextChunk = { text: string; closed: boolean };
function bibtexChunks(text: string): TextChunk[] {
	const chunks: TextChunk[] = [];
	let index = 0;
	while (index < text.length) {
		if (text[index] === '%') {
			const end = text.indexOf('\n', index);
			index = end < 0 ? text.length : end + 1;
			continue;
		}
		if (text[index] !== '@') {
			index++;
			continue;
		}
		if (/^@comment\b(?!\s*[{(])/i.test(text.slice(index))) {
			const end = text.indexOf('\n', index);
			index = end < 0 ? text.length : end + 1;
			continue;
		}
		const header = /^@\s*([a-z]+)\s*([{(])/i.exec(text.slice(index));
		if (!header) {
			index++;
			continue;
		}
		const start = index;
		const comment = header[1].toLowerCase() === 'comment';
		const curly = header[2] === '{';
		const baseDepth = curly ? 1 : 0;
		let depth = baseDepth;
		let quoted = false;
		let closed = false;
		index += header[0].length;
		for (; index < text.length; index++) {
			const character = text[index];
			if (character === '\\') {
				index++;
				continue;
			}
			if (!comment && !quoted && depth === baseDepth && character === '%') {
				const end = text.indexOf('\n', index);
				index = end < 0 ? text.length : end;
				continue;
			}
			if (!comment && character === '"' && depth === baseDepth) quoted = !quoted;
			if (character === '{') depth++;
			if (character === '}') depth--;
			if (
				(curly && depth === 0 && !quoted) ||
				(!curly && character === ')' && depth === 0 && !quoted)
			) {
				index++;
				closed = true;
				break;
			}
		}
		if (!comment) chunks.push({ text: text.slice(start, index), closed });
	}
	return chunks;
}

function recoverBibtexChunks(text: string): string[] {
	const starts = [...text.matchAll(/^\s*@[a-z]+\s*[{(]/gim)]
		.map((match) => match.index)
		.filter((index) => index > 0);
	if (!starts.length) return [text];
	const boundaries = [0, ...starts, text.length];
	return boundaries.slice(0, -1).map((start, index) => text.slice(start, boundaries[index + 1]));
}

function nameTokens(value: string): string[] {
	let depth = 0;
	let start = 0;
	const names: string[] = [];
	for (let index = 0; index < value.length; index++) {
		if (value[index] === '\\') {
			index++;
			continue;
		}
		if (value[index] === '{') depth++;
		if (value[index] === '}') depth--;
		const separator = depth === 0 && /^\s+and\s+/i.exec(value.slice(index));
		if (separator) {
			names.push(value.slice(start, index).trim());
			index += separator[0].length - 1;
			start = index + 1;
		}
	}
	names.push(value.slice(start).trim());
	return names;
}

// Citation.js 0.9.0 emits braced corporate names as family names. Keep its name
// parsing and formatting, restoring only the source's explicit literal marker.
function preserveOrganizationNames(data: ObjectValue, properties: ObjectValue) {
	for (const role of ['author', 'editor', 'translator']) {
		const names = data[role];
		const value = properties[role];
		if (!Array.isArray(names) || typeof value !== 'string') continue;
		nameTokens(value).forEach((token, index) => {
			const name = names[index];
			if (token.startsWith('{') && token.endsWith('}') && object(name)) {
				const literal = [name.given, name['non-dropping-particle'], name.family, name.suffix]
					.filter((part) => typeof part === 'string' && part)
					.join(' ');
				if (literal) names[index] = { literal };
			}
		});
	}
}

function removeExtensions(value: unknown, paths: string[], prefix = ''): void {
	if (Array.isArray(value)) {
		value.forEach((entry, index) => removeExtensions(entry, paths, `${prefix}[${index}]`));
	} else if (object(value)) {
		for (const key of Object.keys(value)) {
			if (key.startsWith('_')) {
				if (value[key] !== undefined && key !== '_cff_mainReference') paths.push(`${prefix}${key}`);
				delete value[key];
			} else removeExtensions(value[key], paths, `${prefix}${key}.`);
		}
	}
}

export async function normalizeBibliography(
	input: NormalizationInput
): Promise<NormalizedBibliography> {
	if (bytes(input.text) > MAX_SOURCE_BYTES)
		throw new BibliographyConversionError('source-too-large');
	const text = input.text
		.replace(/^\uFEFF/, '')
		.replace(/\r\n?/g, '\n')
		.trim();
	if (!text) throw new BibliographyConversionError('empty-input');
	const selected = input.format ?? 'auto';
	if (selected !== 'auto' && !importFormats.some((choice) => choice.value === selected))
		throw new BibliographyConversionError('unrecognized-format');
	let format: ImportFormat;
	try {
		format = selected === 'auto' ? identifyText(text, input.filename) : (selected as ImportFormat);
	} catch (reason) {
		if (reason instanceof BibliographyConversionError) throw reason;
		throw new BibliographyConversionError('invalid-syntax');
	}
	const result: NormalizedBibliography = {
		format: format === 'commonmeta' ? 'commonmeta' : 'csl-json',
		records: [],
		diagnostics: [],
		source: {
			format,
			converter: format === 'commonmeta' ? 'Quirebase' : 'Citation.js',
			version: format === 'commonmeta' ? '1' : '0.9.0',
			filename: input.filename && input.filename.length <= 1024 ? input.filename : null
		}
	};
	const diagnostic = (
		row: number | null,
		severity: 'warning' | 'error',
		code: string,
		message: string
	) => {
		if (result.diagnostics.length < MAX_DIAGNOSTICS)
			result.diagnostics.push({ row, severity, code, message: message.slice(0, 2000) });
		else
			result.diagnostics[MAX_DIAGNOSTICS - 1] = {
				row: null,
				severity: 'warning',
				code: 'diagnostics-truncated',
				message: 'Additional conversion diagnostics were omitted.'
			};
	};
	await loadFormat(format);
	let units: { value: unknown; row: number; forceType?: string }[] = [];
	if (['bibtex', 'bibtxt', 'ris', 'endnote', 'refer', 'refworks'].includes(format)) {
		const taggedTypes = {
			bibtex: '@biblatex/text',
			bibtxt: '@bibtxt/text',
			ris: '@ris/file',
			endnote: '@enw/file',
			refer: '@refer/file',
			refworks: '@refworks/file'
		} as const;
		const forceType = taggedTypes[format as keyof typeof taggedTypes];
		const chunks: TextChunk[] =
			format === 'bibtex'
				? bibtexChunks(text)
				: (format === 'ris'
						? text.split(/\n(?=TY {2}- )/)
						: format === 'endnote'
							? text.split(/\n(?=%0\s)/)
							: format === 'bibtxt'
								? text.split(/\n\s*(?=\[)/)
								: text.split(/\n\s*\n/)
					).map((text) => ({ text, closed: true }));
		if (format !== 'bibtex' && chunks.length > MAX_RECORDS)
			throw new BibliographyConversionError('too-many-records');
		let declarations = '';
		let row = 0;
		for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
			const { text: chunk, closed } = chunks[chunkIndex];
			const declaration = format === 'bibtex' && /^@\s*(string|preamble)\b/i.exec(chunk);
			if (!declaration) row++;
			if (row > MAX_RECORDS) throw new BibliographyConversionError('too-many-records');
			try {
				if (declaration && !closed) throw new Error('Unclosed declaration');
				const parsed: unknown = plugins.input.data(
					format === 'bibtex' ? declarations + chunk : chunk,
					forceType
				);
				if (declaration) {
					// Only validated declarations may affect later records. Keep them
					// outside record numbering, including when reporting syntax errors.
					declarations += `${chunk}\n`;
					continue;
				}
				if (!Array.isArray(parsed) || !parsed.length)
					throw new Error('No bibliographic record found');
				for (const value of parsed) units.push({ value, row });
			} catch (reason) {
				const recovered =
					format === 'bibtex' && !closed
						? recoverBibtexChunks(chunk).flatMap(bibtexChunks)
						: [{ text: chunk, closed }];
				if (recovered.length > 1) {
					chunks.splice(chunkIndex, 1, ...recovered);
					chunkIndex--;
					if (!declaration) row--;
					continue;
				}
				const message = reason instanceof Error ? reason.message : 'Unable to parse record';
				diagnostic(
					declaration ? null : row,
					'error',
					'parse-error',
					declaration
						? `Invalid BibTeX @${declaration[1].toLowerCase()} declaration: ${message}`
						: message
				);
			}
		}
	} else {
		let parsed: unknown;
		try {
			if (['cff', 'hayagriva', 'yaml'].includes(format) && !/^[{[]/.test(text)) {
				await loadFormat('yaml');
				parsed = plugins.input.data(text, '@else/yaml');
			} else parsed = JSON.parse(text);
		} catch {
			throw new BibliographyConversionError('invalid-syntax');
		}
		if (format === 'yaml') {
			format = identifyObject(parsed);
			await loadFormat(format);
			result.format = format === 'commonmeta' ? 'commonmeta' : 'csl-json';
		}
		if (format === 'hayagriva' && object(parsed)) {
			units = Object.entries(parsed).map(([key, value], index) => ({
				value: { [key]: value },
				row: index + 1,
				forceType: '@hayagriva/records'
			}));
		} else {
			if (format === 'bibjson' && object(parsed) && Array.isArray(parsed.records))
				parsed = parsed.records;
			const values = Array.isArray(parsed) ? parsed : [parsed];
			const forceType = {
				'csl-json': '@csl/object',
				bibjson: '@bibjson/record+object',
				cff: '@cff/object',
				zenodo: '@zenodo/metadata+object'
			}[format as 'csl-json'];
			units = values.map((value, index) => ({ value, row: index + 1, forceType }));
		}
	}
	if (units.length > MAX_RECORDS) throw new BibliographyConversionError('too-many-records');
	let bibtexRecords: ReturnType<typeof plugins.input.chain> | undefined;
	if (format === 'bibtex' || format === 'bibtxt') {
		try {
			bibtexRecords = bibtexEntriesToCsl(units.map((unit) => unit.value));
		} catch {
			/* Record conversion below retains partial success if a mapping fails. */
		}
	}
	for (const [unitIndex, { value, row, forceType }] of units.entries()) {
		try {
			if (!object(value)) throw new Error('Expected a bibliographic object');
			const originalId = sourceId(
				value.id ??
					value.label ??
					value.cid ??
					value.ID ??
					(format === 'hayagriva' ? Object.keys(value)[0] : null)
			);
			if (result.format === 'commonmeta') {
				result.records.push({ data: value, row, source_id: originalId, citation_key: null });
				continue;
			}
			const parsed = bibtexRecords?.[unitIndex]
				? [bibtexRecords[unitIndex]]
				: format === 'bibtex' || format === 'bibtxt'
					? bibtexEntriesToCsl([value])
					: format === 'refworks'
						? refworksToCsl(value)
						: plugins.input.chain(value, {
								generateGraph: false,
								strict: true,
								maxChainLength: 10,
								target: '@csl/list+object',
								forceType: forceType ?? plugins.input.type(value)
							});
			const data = ['ris', 'endnote', 'refer'].includes(format) ? plainCslText(parsed) : parsed;
			if (!data.length) throw new Error('No bibliographic record found');
			for (const [entryIndex, entry] of data.entries()) {
				const converted = entry as unknown as ObjectValue;
				if (format === 'bibtex' || format === 'bibtxt') {
					const properties = object(value.properties) ? value.properties : {};
					preserveOrganizationNames(converted, properties);
					const config = plugins.config.get('@bibtex');
					const unknown = Object.keys(properties).filter(
						(key) => !(key in config.constants.fieldTypes)
					);
					if (unknown.length)
						diagnostic(
							row,
							'warning',
							'unmapped-fields',
							`Unrecognized source fields are not imported: ${unknown.join(', ')}`
						);
					if ('file' in properties)
						diagnostic(
							row,
							'warning',
							'attachment-not-imported',
							'Source file references are not uploaded as Documents.'
						);
					if (
						Object.values(properties).some(
							(field) => typeof field === 'string' && /\\[a-z]+/i.test(field)
						)
					)
						diagnostic(
							row,
							'warning',
							'rich-text-converted',
							'TeX commands were converted to CSL rich text; review the resulting metadata.'
						);
					if (typeof value.type === 'string' && !(value.type in config.types.biblatex.source))
						diagnostic(
							row,
							'warning',
							'type-fallback',
							`Unrecognized reference type ${value.type} was converted to ${String(converted.type)}.`
						);
				}
				// The 0.9.0 mixed RIS mapping drops ED/A2 for JOUR. Reuse the plugin's
				// old-dialect name converter for both explicitly supplied editor tags.
				if (format === 'ris' && ('ED' in value || 'A2' in value)) {
					const editors = [
						...new Set(
							[value.A2, value.ED].flatMap((field) =>
								typeof field === 'string' ? [field] : Array.isArray(field) ? field : []
							)
						)
					];
					const editorRecord = plugins.input.data(
						{
							TY: typeof value.TY === 'string' ? value.TY : 'GEN',
							A2: editors.filter((editor): editor is string => typeof editor === 'string')
						},
						'@ris/old+record'
					) as ObjectValue;
					if (editorRecord.editor) converted.editor = editorRecord.editor;
				}
				const extensions: string[] = [];
				removeExtensions(converted, extensions);
				if (extensions.length)
					diagnostic(
						row,
						'warning',
						'converter-extensions',
						`Nonstandard converter fields were omitted: ${extensions.join(', ')}`
					);
				const citationKey =
					typeof converted['citation-key'] === 'string' ? converted['citation-key'] : null;
				if (!('id' in converted)) converted.id = `source-record-${row}-${entryIndex + 1}`;
				result.records.push({
					data: converted,
					row,
					source_id: originalId,
					citation_key: citationKey
				});
			}
		} catch (reason) {
			diagnostic(
				row,
				'error',
				'conversion-error',
				reason instanceof Error ? reason.message : 'Unable to convert record'
			);
		}
	}
	if (result.records.length > MAX_RECORDS)
		throw new BibliographyConversionError('too-many-records');
	if (!result.records.length && !result.diagnostics.length)
		throw new BibliographyConversionError('empty-input');
	if (bytes(JSON.stringify(result)) > MAX_NORMALIZED_BYTES)
		throw new BibliographyConversionError('normalized-too-large');
	return result;
}
