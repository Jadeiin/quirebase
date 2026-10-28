/* eslint-disable lingui/no-unlocalized-strings -- Conversion diagnostics are API/CLI data, not UI messages. */
import { plugins } from '@citation-js/core';
import { decodeHTML } from 'entities/decode';
import { bibtexEntriesToCsl } from './bibtex-reader.ts';
import { mathSegments } from '../inline-math.ts';
import schemaTypes from './schema-types.json' with { type: 'json' };
import { plainCslText, refworksToCsl } from './tagged-reader.ts';
import {
	bibliographyExportFormats,
	BibliographyExportError,
	MAX_EXPORT_BYTES,
	MAX_EXPORT_RECORDS,
	type BibliographyExport,
	type ExportDiagnostic,
	type ExportCapabilities,
	type ExportEnvelope,
	type ExportFormat,
	type ExportWriterOptions
} from './export-types.ts';

type RecordValue = Record<string, unknown>;
type BibEntry = {
	type: string;
	label: string;
	properties: Record<string, string>;
	annotations?: Record<string, Record<string, string>>;
};
type TaggedEntry = { fields: Record<string, string | string[]> };
const object = (value: unknown): value is RecordValue =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const byteSize = (value: string) => new TextEncoder().encode(value).byteLength;
const formatOutput = plugins.output.format as unknown as (
	format: string,
	data: unknown,
	options?: RecordValue
) => unknown;

export function validateExportEnvelope(envelope: ExportEnvelope): void {
	if (
		!object(envelope) ||
		!['csl-json', 'commonmeta', 'csl'].includes(envelope.format) ||
		!Array.isArray(envelope.records) ||
		!envelope.records.every(object) ||
		!(envelope.content === null || typeof envelope.content === 'string') ||
		(envelope.format === 'csl' && typeof envelope.content !== 'string') ||
		(envelope.format !== 'csl' && envelope.content !== null)
	)
		throw new BibliographyExportError(
			'invalid-envelope',
			'Expected a bibliography export envelope.'
		);
	if (envelope.records.length > MAX_EXPORT_RECORDS)
		throw new BibliographyExportError(
			'export-too-large',
			'Export at most 10,000 records at a time; export this library in smaller batches.'
		);
	let text: string;
	try {
		text = JSON.stringify(envelope);
	} catch {
		throw new BibliographyExportError('invalid-envelope');
	}
	if (byteSize(text) > MAX_EXPORT_BYTES)
		throw new BibliographyExportError(
			'export-too-large',
			'Export at most 32 MiB at a time; export this library in smaller batches.'
		);
	const keys = new Set<string>();
	for (const record of envelope.records) {
		if (
			typeof record.id !== 'string' ||
			!record.id ||
			typeof record.type !== 'string' ||
			!record.type
		)
			throw new BibliographyExportError(
				'invalid-record',
				'Every export record requires its server-assigned identity and type.'
			);
		const validTypes: readonly string[] =
			envelope.format === 'commonmeta' ? schemaTypes.commonmeta : schemaTypes.csl;
		if (!validTypes.includes(record.type))
			throw new BibliographyExportError(
				'invalid-record',
				'Export record types must match the source metadata schema.'
			);
		if (envelope.format !== 'csl-json') continue;
		const key = record['citation-key'];
		if (
			typeof key !== 'string' ||
			!key ||
			key !== record.id ||
			/\p{Cc}/u.test(key) ||
			keys.has(key)
		)
			throw new BibliographyExportError(
				'invalid-citation-key',
				'CSL records require unique, resolved citation keys matching their IDs.'
			);
		keys.add(key);
	}
}

function validateOptions(options: ExportWriterOptions): void {
	if (
		!object(options) ||
		!bibliographyExportFormats.some((format) => format.value === options.format)
	)
		throw new BibliographyExportError('unsupported-format');
	const capabilities: ExportCapabilities = bibliographyExportFormats.find(
		(format) => format.value === options.format
	)!.capabilities;
	for (const key of Object.keys(options)) {
		if (key === 'format') continue;
		if (!Object.hasOwn(capabilities, key) || !capabilities[key as keyof ExportCapabilities])
			throw new BibliographyExportError(
				'invalid-options',
				`Option ${key} is not supported by ${options.format}.`
			);
	}
	for (const [key, allowed] of Object.entries({
		encoding: ['unicode', 'latex'],
		lineEnding: ['lf', 'crlf'],
		indent: ['tab', 'two-spaces', 'four-spaces'],
		fieldOrder: ['source', 'alphabetical']
	})) {
		if (key in options && !allowed.includes(String(options[key as keyof ExportWriterOptions])))
			throw new BibliographyExportError('invalid-options', `Invalid ${key} option.`);
	}
	for (const key of ['preserveCase', 'prettyPrint']) {
		if (key in options && typeof options[key as keyof ExportWriterOptions] !== 'boolean')
			throw new BibliographyExportError('invalid-options', `Invalid ${key} option.`);
	}
	if (
		options.bibtexExcludedFields !== undefined &&
		(!Array.isArray(options.bibtexExcludedFields) ||
			options.bibtexExcludedFields.length > 200 ||
			!options.bibtexExcludedFields.every(
				(field) =>
					typeof field === 'string' &&
					/^[A-Za-z][A-Za-z0-9_:+-]{0,99}$/.test(field) &&
					!['id', 'entrytype', 'type', 'label', 'citation-key'].includes(field.toLowerCase())
			))
	)
		throw new BibliographyExportError('invalid-options', 'Invalid BibTeX field exclusions.');
}

async function loadWriter(format: ExportFormat): Promise<void> {
	switch (format) {
		case 'bibtex':
		case 'biblatex':
		case 'bibtxt':
			await import('@citation-js/plugin-bibtex');
			break;
		case 'ris':
			await import('@citation-js/plugin-ris');
			break;
		case 'endnote':
			await import('@citation-js/plugin-enw');
			break;
		case 'refer':
			await import('@citation-js/plugin-refer');
			break;
		case 'refworks':
			await import('@citation-js/plugin-refworks');
			break;
		case 'hayagriva':
			await import('@citation-js/plugin-hayagriva');
			break;
		case 'yaml':
			await import('@citation-js/plugin-yaml');
			break;
		case 'cff':
			await import('@citation-js/plugin-cff');
	}
}

const decodeEntities = decodeHTML;
function canonicalText(
	value: string,
	plain = false,
	projectText: (text: string) => string = (text) => text
): string {
	let text = value.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
	text = text.replace(/<\/?(?:p|div|br)\b[^>]*>/gi, ' ');
	if (plain)
		return decodeEntities(text.replace(/<[^>]*>/g, ''))
			.replace(/\s+/g, ' ')
			.trim();
	text = text.replace(/<(\/?)em>/gi, '<$1i>').replace(/<(\/?)strong>/gi, '<$1b>');
	return text.replace(/<[^>]*>|[^<]+/g, (part) =>
		part.startsWith('<') ? part : projectText(decodeEntities(part))
	);
}
function warning(diagnostics: ExportDiagnostic[], row: number, code: string, message: string) {
	if (diagnostics.length === 1999) {
		diagnostics.push({
			row: null,
			severity: 'warning',
			code: 'diagnostics-truncated',
			message:
				'Further conversion warnings were omitted. Use CSL-JSON or Commonmeta to retain complete metadata.'
		});
		return;
	}
	if (diagnostics.length >= 2000) return;
	if (
		diagnostics.length < 2000 &&
		!diagnostics.some(
			(entry) => entry.row === row && entry.code === code && entry.message === message
		)
	)
		diagnostics.push({ row, severity: 'warning', code, message });
}

// Keep native plugin mappings. Object output lets us avoid their unsafe line
// wrapping, select fields, and serialize without reparsing bibliographic values.
function bibtexText(
	records: RecordValue[],
	options: ExportWriterOptions,
	diagnostics: ExportDiagnostic[]
): string {
	const config = plugins.config.get('@bibtex');
	const previous = { ...config.format };
	const replacements = new Map<string, string>();
	const markers = new Map<string, string>();
	let sequence = 0;
	const markerPrefix = `QBX${Math.random().toString(36).slice(2)}X`;
	const markerPattern = new RegExp(`${markerPrefix}\\d+XQ`, 'g');
	const protect = (value: string, replacement = value) => {
		const existing = markers.get(replacement);
		if (existing) return existing;
		const marker = `${markerPrefix}${sequence++}XQ`;
		replacements.set(marker, replacement);
		markers.set(replacement, marker);
		return marker;
	};
	const constants = config.constants as unknown as {
		commands: Record<string, string>;
		mathCommands: Record<string, string>;
		ligatures: Record<string, string>;
		diacritics: Record<string, string>;
	};
	const encodable = new Set(
		Object.values(constants.commands).concat(
			Object.values(constants.mathCommands),
			Object.values(constants.ligatures),
			Object.values(constants.diacritics)
		)
	);
	const protectUnicode = (text: string, row: number) =>
		options.encoding !== 'latex'
			? text.replace(/[^\p{ASCII}]+/gu, (value) => protect(value))
			: Array.from(text)
					.map((character) => {
						if (character.codePointAt(0)! < 128) return character;
						if (
							Array.from(character.normalize('NFKD')).every(
								(part) => part.codePointAt(0)! < 128 || encodable.has(part)
							) ||
							encodable.has(character)
						)
							return character;
						warning(
							diagnostics,
							row,
							'latex-unmapped-unicode',
							'Some characters have no portable LaTeX mapping; their Unicode text was retained.'
						);
						return protect(character);
					})
					.join('');
	const restore = (value: string) =>
		value.replace(markerPattern, (marker) => replacements.get(marker) ?? marker);
	try {
		Object.assign(config.format, { asciiOnly: true, checkLabel: false, useIdAsLabel: true });
		const encoded = records.map((record, index) => {
			const row = index + 1;
			const project = (value: unknown): unknown => {
				if (typeof value === 'string') {
					// Protect TeX before HTML projection: comparisons inside a math
					// span can contain literal < and > without being markup.
					const mathProtected = mathSegments(value)
						.map((segment) =>
							segment.math
								? protect(segment.value, `$${decodeEntities(segment.value)}$`)
								: segment.value
						)
						.join('');
					// Entity-decoded angle brackets are literal text, even when they
					// spell a tag recognized by the native HTML-aware writer.
					const text = canonicalText(mathProtected, false, (text) =>
						text.replace(/[<>]/g, (character) =>
							protect(character, character === '<' ? '\\textless{}' : '\\textgreater{}')
						)
					);
					return protectUnicode(text, row);
				}
				if (Array.isArray(value)) return value.map(project);
				if (object(value))
					return Object.fromEntries(
						Object.entries(value).map(([key, item]) => [key, project(item)])
					);
				return value;
			};
			const projected = project(record) as RecordValue;
			// Server identity and literal identifiers bypass display-text projection.
			projected.id = record.id;
			projected['citation-key'] = record['citation-key'];
			for (const key of ['DOI', 'URL'])
				if (typeof record[key] === 'string') projected[key] = record[key];
			if (
				/[\s,={}()\\%]/u.test(String(record.id)) ||
				(options.format === 'bibtxt' && /[[\]]/.test(String(record.id)))
			)
				throw new BibliographyExportError(
					'invalid-citation-key',
					'This citation key cannot be represented safely in BibTeX.'
				);
			for (const [role, names] of Object.entries(projected)) {
				if (!Array.isArray(names) || !names.every(object)) continue;
				projected[role] = names.map((name) => {
					const familyOnly =
						typeof name.family === 'string' &&
						!name.given &&
						!name['non-dropping-particle'] &&
						!name['dropping-particle'] &&
						!name.suffix;
					const unescapedName =
						typeof name.literal === 'string'
							? name.literal
							: familyOnly
								? String(name.family)
								: null;
					if (unescapedName !== null) {
						// The native writer skips escaping corporate/family-only names; encode them
						// through its ordinary literal-field converter before substitution.
						const entry = (
							formatOutput('biblatex', [{ type: 'document', abstract: unescapedName }], {
								format: 'object'
							}) as BibEntry[]
						)[0];
						const protectedName = protect(unescapedName, restore(entry.properties.abstract ?? ''));
						return typeof name.literal === 'string'
							? { ...name, literal: protectedName }
							: { ...name, family: protectedName };
					}
					if (name['dropping-particle'])
						return {
							...name,
							given: [name.given, name['dropping-particle']].filter(Boolean).join(' ')
						};
					return name;
				});
			}
			if (options.preserveCase && typeof projected.title === 'string')
				projected.title = `<span class="nocase">${projected.title}</span>`;
			return projected;
		});
		const entries = formatOutput(options.format, encoded, { format: 'object' }) as BibEntry[];
		const excluded = new Set(
			(options.bibtexExcludedFields ?? []).map((field) => field.toLowerCase())
		);
		const indent =
			options.indent === 'two-spaces' ? '  ' : options.indent === 'four-spaces' ? '    ' : '\t';
		return (
			entries
				.map((entry, index) => {
					if (entry.label !== records[index]['citation-key'])
						throw new BibliographyExportError('citation-key-changed');
					const properties = { ...entry.properties };
					for (const [field, annotations] of Object.entries(entry.annotations ?? {})) {
						if (excluded.has(field.toLowerCase())) continue;
						for (const [label, value] of Object.entries(annotations))
							properties[`${field}+an${label === 'default' ? '' : `:${label}`}`] = value;
					}
					let fields = Object.entries(properties).filter(
						([field]) => !excluded.has(field.toLowerCase())
					);
					if (options.fieldOrder === 'alphabetical')
						fields = fields.sort(([a], [b]) => a.localeCompare(b, 'en'));
					fields = fields.map(([field, value]) => {
						const kind = config.constants.fieldTypes[field]?.[1];
						if (kind === 'uri' || kind === 'verbatim') {
							// Backslash escapes change native verbatim data. Retain it literally,
							// or fail if field delimiters cannot safely contain the value.
							value = restore(value);
							if (/[\p{Cc}\s\\{}]/u.test(value))
								throw new BibliographyExportError(
									'unrepresentable-identifier',
									'This identifier cannot be represented literally and safely in this format; use CSL-JSON or Commonmeta.'
								);
						}
						return [field, value];
					});
					if (options.format === 'bibtxt')
						return `[${entry.label}]\n${fields.map(([field, value]) => `${indent}${field}: ${restore(value).replace(/\r?\n/g, ' ')}`).join('\n')}\n${indent}type: ${entry.type}`;
					return `@${entry.type}{${entry.label},\n${fields.map(([field, value]) => `${indent}${field} = {${restore(value)}},`).join('\n')}\n}`;
				})
				.join('\n\n') + (entries.length ? '\n' : '')
		);
	} finally {
		Object.assign(config.format, previous);
	}
}

function taggedText(
	records: RecordValue[],
	format: 'ris' | 'endnote' | 'refer' | 'refworks',
	diagnostics: ExportDiagnostic[]
): string {
	const prepared = records.map((record, index) => {
		let changed = false;
		const project = (value: unknown): unknown => {
			if (typeof value === 'string') {
				const text = canonicalText(value, true);
				if (text !== value) changed = true;
				return text;
			}
			if (Array.isArray(value)) return value.map(project);
			if (object(value))
				return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, project(item)]));
			return value;
		};
		const projected = Object.fromEntries(
			Object.entries(record).map(([key, value]) => [
				key,
				['id', 'citation-key', 'DOI', 'URL'].includes(key) ? value : project(value)
			])
		);
		for (const key of ['DOI', 'URL']) {
			const value = projected[key];
			if (typeof value === 'string' && (/\p{Cc}/u.test(value) || value.trim() !== value))
				throw new BibliographyExportError(
					'unrepresentable-identifier',
					'This identifier cannot be represented literally on a tagged format line; use CSL-JSON or Commonmeta.'
				);
		}
		if (changed)
			warning(
				diagnostics,
				index + 1,
				'display-text-converted',
				'Rich text and line breaks were projected to plain text for this tagged format.'
			);
		for (const names of Object.values(projected)) {
			if (!Array.isArray(names) || !names.every(object)) continue;
			for (const name of names) {
				if (typeof name.literal === 'string' && name.literal.includes(','))
					warning(
						diagnostics,
						index + 1,
						'name-structure',
						'Corporate names containing commas may be interpreted as personal names by other readers.'
					);
				if (format === 'ris' || format === 'refworks') {
					if (name['non-dropping-particle'] || name['dropping-particle'])
						warning(
							diagnostics,
							index + 1,
							'name-structure',
							'Name particles were retained in display names; this format cannot distinguish their CSL structure.'
						);
					if (name['non-dropping-particle'])
						name.family = [name['non-dropping-particle'], name.family].filter(Boolean).join(' ');
					if (name['dropping-particle'])
						name.given = [name.given, name['dropping-particle']].filter(Boolean).join(' ');
				}
			}
		}
		return projected;
	});
	const nativeFormat = format === 'endnote' ? 'enw' : format;
	let literalTagMarker = 'qbxrefworksliteralx';
	const preparedSource = format === 'refworks' ? JSON.stringify(prepared) : '';
	while (preparedSource.includes(literalTagMarker)) literalTagMarker += 'x';
	// RefWorks' HTML-aware writer must not turn plaintext literal tags into
	// native formatting tokens. Restore their angle brackets after its mapping.
	const nativeRecords =
		format === 'refworks'
			? prepared.map((record) =>
					Object.fromEntries(
						Object.entries(record).map(([key, value]) => [
							key,
							typeof value === 'string' ? value.replaceAll('<', literalTagMarker) : value
						])
					)
				)
			: prepared;
	const mapped = formatOutput(nativeFormat, nativeRecords, { format: 'object', spec: 'mixed' });
	const entries =
		format === 'ris'
			? (mapped as Record<string, string | string[]>[])
			: (mapped as TaggedEntry[]).map((entry) => entry.fields);
	if (entries.length !== records.length)
		throw new BibliographyExportError(
			'invalid-writer-output',
			'The native writer changed the record count.'
		);
	return (
		entries
			.map((fields, index) => {
				const record = prepared[index];
				// Server-resolved keys are authoritative. RIS truncates its native ID
				// to 20 characters; the other tagged formats may omit their key tags.
				if (format === 'ris' || format === 'refworks') fields.ID = String(record.id);
				if (format === 'endnote') fields.F = String(record['citation-key']);
				if (format === 'refer') fields.L = String(record['citation-key']);
				if (format === 'refworks') fields.IP = String(record['citation-key']);
				const names = (role: string) =>
					(Array.isArray(record[role]) ? record[role].filter(object) : []).map((name) => {
						if (name.literal) return String(name.literal);
						return [name.family, name.given, name.suffix].filter(Boolean).join(', ');
					});
				// UPSTREAM: mixed/new RIS and ENW omit editors on journal articles.
				if (format === 'ris' && names('editor').length) fields.A2 = names('editor');
				if (format === 'endnote' && !fields.E && names('editor').length) {
					const editorEntry = (
						formatOutput('enw', [{ ...record, author: record.editor, editor: undefined }], {
							format: 'object'
						}) as TaggedEntry[]
					)[0];
					fields.E = editorEntry.fields.A;
				}
				const lines: string[] = [];
				const emit = (tag: string, value: unknown) => {
					for (const item of Array.isArray(value) ? value : [value]) {
						if (item === undefined || item === null) continue;
						const literal =
							format === 'refworks' ? String(item).replaceAll(literalTagMarker, '<') : String(item);
						const text = literal.replace(/[\p{Cc}]+/gu, ' ').trim();
						lines.push(
							format === 'ris'
								? `${tag}  - ${text}`
								: format === 'refworks'
									? `${tag} ${text}`
									: `%${tag} ${text}`
						);
					}
				};
				if (format === 'ris') emit('TY', fields.TY);
				if (format === 'refworks') emit('RT', fields.RT);
				for (const [tag, value] of Object.entries(fields)) {
					if ((format === 'ris' && tag === 'TY') || (format === 'refworks' && tag === 'RT'))
						continue;
					emit(tag, value);
				}
				if (format === 'ris') lines.push('ER  - ');
				return lines.join('\n');
			})
			.join('\n\n') + (entries.length ? '\n' : '')
	);
}

function formatLosses(
	text: string,
	records: RecordValue[],
	format: ExportFormat,
	diagnostics: ExportDiagnostic[]
) {
	const forceTypes: Partial<Record<ExportFormat, Parameters<typeof plugins.input.data>[1]>> = {
		// Match the normalizer's BibLaTeX field reader for every .bib file.
		bibtex: '@biblatex/text',
		biblatex: '@biblatex/text',
		bibtxt: '@bibtxt/text',
		ris: '@ris/file',
		endnote: '@enw/file',
		refer: '@refer/file',
		refworks: '@refworks/file',
		hayagriva: '@hayagriva/file',
		cff: '@else/yaml'
	};
	const forceType = forceTypes[format];
	if (!forceType || !records.length) return;
	try {
		let parsed: ReturnType<typeof plugins.input.chain>;
		if (['bibtex', 'biblatex', 'bibtxt'].includes(format))
			parsed = bibtexEntriesToCsl(plugins.input.data(text, forceType) as unknown[]);
		else if (format === 'refworks')
			parsed = (plugins.input.data(text, '@refworks/file') as unknown[]).flatMap(refworksToCsl);
		else {
			parsed = plugins.input.chain(text, { forceType, generateGraph: false } as Parameters<
				typeof plugins.input.chain
			>[1]);
			if (['ris', 'endnote', 'refer'].includes(format)) parsed = plainCslText(parsed);
		}
		if (parsed.length !== records.length) throw new Error('Record count changed.');
		const keyed =
			format === 'hayagriva'
				? new Map(parsed.map((record) => [record['citation-key'], record]))
				: null;
		for (let index = 0; index < records.length; index++) {
			const source = records[index];
			const target = (keyed
				? keyed.get(String(source['citation-key']))
				: parsed[index]) as unknown as RecordValue | undefined;
			if (!target) throw new Error('Record count changed.');
			if (format !== 'cff' && (target['citation-key'] ?? target.id) !== source.id)
				throw new Error('Citation key changed.');
			if (
				['DOI', 'URL'].some(
					(key) => typeof source[key] === 'string' && key in target && target[key] !== source[key]
				)
			)
				throw new BibliographyExportError(
					'unrepresentable-identifier',
					'This format or its reader changes a literal DOI or URL; use CSL-JSON or Commonmeta.'
				);
			if (target.type !== source.type)
				warning(
					diagnostics,
					index + 1,
					'type-converted',
					`This format represents ${source.type} as ${target.type}; use CSL-JSON or Commonmeta to retain its type.`
				);
			const missing = Object.keys(source).filter(
				(key) =>
					!['id', 'citation-key'].includes(key) && source[key] !== undefined && !(key in target)
			);
			if (missing.length)
				warning(
					diagnostics,
					index + 1,
					'format-limitations',
					`This format or its reader does not retain these CSL fields: ${missing.sort().join(', ')}. Use CSL-JSON or Commonmeta for complete metadata.`
				);
			const changedScalars = Object.entries(source)
				.filter(([key, value]) => {
					if (
						['id', 'citation-key', 'type'].includes(key) ||
						!(key in target) ||
						!['string', 'number'].includes(typeof value) ||
						!['string', 'number'].includes(typeof target[key])
					)
						return false;
					if (key === 'DOI' || key === 'URL') return value !== target[key];
					const normalize = (item: unknown) => {
						let text = canonicalText(String(item), true);
						if (key === 'page') text = text.replace(/[–—]/g, '-');
						if (key === 'keyword')
							text = text
								.split(',')
								.map((word) => word.trim())
								.join(',');
						return text;
					};
					return normalize(value) !== normalize(target[key]);
				})
				.map(([key]) => key);
			if (changedScalars.length)
				warning(
					diagnostics,
					index + 1,
					'field-converted',
					`Some field values change in this format or its corresponding reader: ${changedScalars.sort().join(', ')}. Use CSL-JSON or Commonmeta to retain exact metadata.`
				);
			for (const [key, value] of Object.entries(source)) {
				if (
					typeof value === 'string' &&
					/<\/?[A-Za-z][^>]*>/.test(value) &&
					key in target &&
					target[key] !== value
				)
					warning(
						diagnostics,
						index + 1,
						'rich-text-converted',
						'Some rich-text or case-protection markup changes in this format or its corresponding reader.'
					);
				if (
					Array.isArray(value) &&
					value.length &&
					value.every(
						(name) => object(name) && ['family', 'given', 'literal'].some((part) => part in name)
					) &&
					key in target &&
					stableJson(value) !== stableJson(target[key])
				)
					warning(
						diagnostics,
						index + 1,
						'name-structure',
						'Some name structure changes in this format or its corresponding reader; use CSL-JSON or Commonmeta to retain name metadata.'
					);
				if (
					['issued', 'accessed', 'event-date'].includes(key) &&
					key in target &&
					stableJson(value) !== stableJson(target[key])
				)
					warning(
						diagnostics,
						index + 1,
						'date-converted',
						'Some date structure changes in this format or its corresponding reader; use CSL-JSON or Commonmeta to retain date metadata.'
					);
			}
		}
	} catch (reason) {
		if (reason instanceof BibliographyExportError) throw reason;
		throw new BibliographyExportError(
			'invalid-writer-output',
			'The converted bibliography could not be read back safely; use CSL-JSON or Commonmeta for these records.'
		);
	}
}

function stableJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
	if (object(value))
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
			.join(',')}}`;
	return JSON.stringify(value) ?? 'undefined';
}

export async function exportBibliography(
	envelope: ExportEnvelope,
	options: ExportWriterOptions
): Promise<BibliographyExport> {
	validateExportEnvelope(envelope);
	validateOptions(options);
	const format = bibliographyExportFormats.find((choice) => choice.value === options.format)!;
	const diagnostics: ExportDiagnostic[] = [];
	const expected =
		options.format === 'csl' ? 'csl' : options.format === 'commonmeta' ? 'commonmeta' : 'csl-json';
	if (envelope.format !== expected)
		throw new BibliographyExportError(
			'source-format-mismatch',
			`This writer requires ${expected} source records.`
		);
	const records = structuredClone(envelope.records);
	let text: string;
	if (options.format === 'csl') text = envelope.content!;
	else if (options.format === 'csl-json' || options.format === 'commonmeta')
		text = JSON.stringify(records, null, options.prettyPrint === false ? undefined : 2) + '\n';
	else {
		await loadWriter(options.format);
		try {
			if (['bibtex', 'biblatex', 'bibtxt'].includes(options.format))
				text = bibtexText(records, options, diagnostics);
			else if (
				options.format === 'ris' ||
				options.format === 'endnote' ||
				options.format === 'refer' ||
				options.format === 'refworks'
			)
				text = taggedText(records, options.format, diagnostics);
			else if (options.format === 'cff') {
				if (records.length !== 1 || !['software', 'dataset'].includes(String(records[0].type)))
					throw new BibliographyExportError(
						'cff-requires-single-software-or-dataset',
						'CFF export requires exactly one Software or Dataset; use another format for a bibliography.'
					);
				const main = records[0];
				warning(
					diagnostics,
					1,
					'citation-key-omitted',
					'CFF does not have a Citation Key field. Use CSL-JSON or CSL YAML to retain resolved citation keys.'
				);
				if (
					typeof main.title !== 'string' ||
					!main.title.trim() ||
					!Array.isArray(main.author) ||
					!main.author.length ||
					!main.author.every(
						(name) =>
							object(name) &&
							['literal', 'given', 'family'].some(
								(key) => typeof name[key] === 'string' && name[key].trim()
							)
					)
				)
					throw new BibliographyExportError(
						'cff-required-fields',
						'CFF requires a title and at least one author.'
					);
				if (
					object(main.issued) &&
					Array.isArray(main.issued['date-parts']) &&
					Array.isArray(main.issued['date-parts'][0]) &&
					main.issued['date-parts'][0].length < 3
				) {
					delete main.issued;
					warning(
						diagnostics,
						1,
						'partial-date-omitted',
						'CFF requires complete release dates; the partial date was omitted instead of inventing a month or day.'
					);
				}
				text = String(formatOutput('cff', records, { main: main.id }));
			} else {
				if (
					options.format === 'hayagriva' &&
					records.some((record) => record['citation-key'] === '__proto__')
				)
					throw new BibliographyExportError(
						'invalid-citation-key',
						'The native Hayagriva writer cannot safely represent this citation key.'
					);
				// JS object enumeration reorders integer-shaped Hayagriva keys.
				// One-record mappings preserve the server's physical file order.
				text =
					options.format === 'hayagriva'
						? records.map((record) => String(formatOutput('hayagriva', [record]))).join('')
						: String(formatOutput(options.format, records));
			}
			// Check expansion before allocating the corresponding reader's output.
			if (byteSize(text) > MAX_EXPORT_BYTES)
				throw new BibliographyExportError(
					'export-too-large',
					'The converted file exceeds 32 MiB; export this library in smaller batches.'
				);
			formatLosses(text, envelope.records, options.format, diagnostics);
		} catch (reason) {
			if (reason instanceof BibliographyExportError) throw reason;
			throw new BibliographyExportError(
				'export-failed',
				reason instanceof Error ? reason.message : String(reason)
			);
		}
	}
	text = text.replace(/\r\n|\r/g, '\n');
	if (options.lineEnding === 'crlf') text = text.replace(/\n/g, '\r\n');
	if (byteSize(text) > MAX_EXPORT_BYTES)
		throw new BibliographyExportError(
			'export-too-large',
			'The converted file exceeds 32 MiB; export this library in smaller batches.'
		);
	return {
		text,
		filename:
			options.format === 'csl' ? 'quirebase-citations.txt' : `quirebase-export.${format.extension}`,
		mediaType: format.mediaType,
		diagnostics
	};
}
