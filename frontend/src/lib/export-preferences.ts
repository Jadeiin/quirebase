import { msg } from '#lib/i18n.js';
import {
	bibliographyExportFormats,
	type ExportCapabilities,
	type ExportFormat,
	type ExportWriterOptions
} from '#lib/bibliography/export-types.js';

const formatLabels = {
	csl: msg('CSL citation'),
	bibtex: msg('BibTeX'),
	biblatex: msg('BibLaTeX'),
	bibtxt: msg('Bib.TXT'),
	ris: msg('RIS'),
	'csl-json': msg('CSL-JSON'),
	commonmeta: msg('Commonmeta'),
	cff: msg('CFF'),
	endnote: msg('EndNote tagged (.enw)'),
	hayagriva: msg('Hayagriva'),
	refer: msg('Refer / BibIX'),
	refworks: msg('RefWorks'),
	yaml: msg('YAML')
};
export const bibliographyFormats = bibliographyExportFormats.map((format) => ({
	...format,
	capabilities: format.capabilities as ExportCapabilities,
	label: formatLabels[format.value]
}));

export type ExportPreferences = {
	citation: {
		format: ExportFormat;
		style: string;
		includeAbstract: boolean;
		preserveCase: boolean;
		encoding: 'unicode' | 'latex';
		doiPolicy: 'include' | 'omit';
		urlPolicy: 'include' | 'omit' | 'omit_when_doi';
		excludedFields: string;
		sortBy: 'input' | 'citation_key' | 'author' | 'published' | 'publication' | 'title';
		sortDirection: 'asc' | 'desc';
		citationKeyFormula: string;
		citationKeyForceAscii: boolean;
		prettyPrint: boolean;
		lineEnding: 'lf' | 'crlf';
		bibtexExcludedFields: string;
		indent: 'tab' | 'two-spaces' | 'four-spaces';
		fieldOrder: 'source' | 'alphabetical';
	};
	document: { includeAnnotations: boolean; includeSupplements: boolean };
};

export const defaultExportPreferences: ExportPreferences = {
	citation: {
		format: 'csl',
		style: 'apa',
		includeAbstract: true,
		preserveCase: false,
		encoding: 'unicode',
		doiPolicy: 'include',
		urlPolicy: 'include',
		excludedFields: '',
		sortBy: 'input',
		sortDirection: 'asc',
		citationKeyFormula: 'auth.capitalize + year + shorttitle(1).capitalize',
		citationKeyForceAscii: true,
		prettyPrint: true,
		lineEnding: 'lf',
		bibtexExcludedFields: '',
		indent: 'two-spaces',
		fieldOrder: 'source'
	},
	document: { includeAnnotations: false, includeSupplements: false }
};

export function exportPreferencesKey(userId: string): string {
	return `quirebase:export-preferences:v1:account:${userId}`;
}

function citationStyleKey(userId: string, workspaceId: string): string {
	return `${exportPreferencesKey(userId)}:workspace:${workspaceId}:citation-style`;
}

function cloneDefaults(): ExportPreferences {
	return structuredClone(defaultExportPreferences);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function enumValue<T extends string>(value: unknown, values: readonly T[]): T | undefined {
	return typeof value === 'string' && values.includes(value as T) ? (value as T) : undefined;
}

function stringValue(value: unknown, maxLength: number): string | undefined {
	return typeof value === 'string' && value.length <= maxLength ? value : undefined;
}

function booleanValue(value: unknown): boolean | undefined {
	return typeof value === 'boolean' ? value : undefined;
}

export function readExportPreferences(userId: string, workspaceId = ''): ExportPreferences {
	const preferences = cloneDefaults();
	try {
		// Citation Styles belong to a Workspace; the other browser defaults belong to the User.
		if (workspaceId) {
			preferences.citation.style =
				stringValue(localStorage.getItem(citationStyleKey(userId, workspaceId)), 240) ??
				preferences.citation.style;
		}
		const stored = localStorage.getItem(exportPreferencesKey(userId));
		if (!stored) return preferences;
		const parsed: unknown = JSON.parse(stored);
		if (!isRecord(parsed) || parsed.schemaVersion !== 1) return preferences;
		if (!isRecord(parsed.citation) || !isRecord(parsed.document)) return preferences;

		const citation = parsed.citation;
		preferences.citation.format =
			enumValue(
				citation.format,
				bibliographyFormats.map((format) => format.value)
			) ?? preferences.citation.format;
		preferences.citation.includeAbstract =
			booleanValue(citation.includeAbstract) ?? preferences.citation.includeAbstract;
		preferences.citation.preserveCase =
			booleanValue(citation.preserveCase) ?? preferences.citation.preserveCase;
		preferences.citation.encoding =
			enumValue(citation.encoding, ['unicode', 'latex']) ?? preferences.citation.encoding;
		preferences.citation.doiPolicy =
			enumValue(citation.doiPolicy, ['include', 'omit']) ?? preferences.citation.doiPolicy;
		preferences.citation.urlPolicy =
			enumValue(citation.urlPolicy, ['include', 'omit', 'omit_when_doi']) ??
			preferences.citation.urlPolicy;
		preferences.citation.excludedFields =
			stringValue(citation.excludedFields, 8192) ?? preferences.citation.excludedFields;
		preferences.citation.sortBy =
			enumValue(citation.sortBy, [
				'input',
				'citation_key',
				'author',
				'published',
				'publication',
				'title'
			]) ?? preferences.citation.sortBy;
		preferences.citation.sortDirection =
			enumValue(citation.sortDirection, ['asc', 'desc']) ?? preferences.citation.sortDirection;
		preferences.citation.citationKeyFormula =
			stringValue(citation.citationKeyFormula, 1000) ?? preferences.citation.citationKeyFormula;
		preferences.citation.citationKeyForceAscii =
			booleanValue(citation.citationKeyForceAscii) ?? preferences.citation.citationKeyForceAscii;
		preferences.citation.prettyPrint =
			booleanValue(citation.prettyPrint) ?? preferences.citation.prettyPrint;
		preferences.citation.lineEnding =
			enumValue(citation.lineEnding, ['lf', 'crlf']) ?? preferences.citation.lineEnding;
		preferences.citation.bibtexExcludedFields =
			stringValue(citation.bibtexExcludedFields, 8192) ?? preferences.citation.bibtexExcludedFields;
		preferences.citation.indent =
			enumValue(citation.indent, ['tab', 'two-spaces', 'four-spaces']) ??
			preferences.citation.indent;
		preferences.citation.fieldOrder =
			enumValue(citation.fieldOrder, ['source', 'alphabetical']) ?? preferences.citation.fieldOrder;
		preferences.document.includeAnnotations =
			booleanValue(parsed.document.includeAnnotations) ?? preferences.document.includeAnnotations;
		preferences.document.includeSupplements =
			booleanValue(parsed.document.includeSupplements) ?? preferences.document.includeSupplements;
		return preferences;
	} catch {
		return preferences;
	}
}

export function bibliographyExportParameters(
	citation: ExportPreferences['citation'],
	format: string
) {
	const native = format === 'commonmeta';
	return {
		file_format: (native ? 'commonmeta' : format === 'csl' ? 'csl' : 'csl-json') as
			'commonmeta' | 'csl' | 'csl-json',
		style: citation.style,
		include_abstract: native || citation.includeAbstract,
		sort_by: format === 'csl' ? 'input' : citation.sortBy,
		sort_direction:
			format === 'csl' || citation.sortBy === 'input' ? 'asc' : citation.sortDirection,
		citation_key_formula: citation.citationKeyFormula,
		citation_key_force_ascii: citation.citationKeyForceAscii,
		doi_policy: native ? 'include' : citation.doiPolicy,
		url_policy: native ? 'include' : citation.urlPolicy,
		excluded_fields: native ? [] : citation.excludedFields.split(/[,\s]+/).filter(Boolean)
	};
}

export function bibliographyWriterOptions(
	citation: ExportPreferences['citation'],
	format: string
): ExportWriterOptions {
	const choice = bibliographyExportFormats.find((choice) => choice.value === format);
	if (!choice) throw new Error('Unknown bibliography output format');
	const supports: ExportCapabilities = choice.capabilities;
	return {
		format: choice.value,
		...(supports.encoding ? { encoding: citation.encoding } : {}),
		...(supports.preserveCase ? { preserveCase: citation.preserveCase } : {}),
		...(supports.prettyPrint ? { prettyPrint: citation.prettyPrint } : {}),
		...(supports.lineEnding ? { lineEnding: citation.lineEnding } : {}),
		...(supports.bibtexExcludedFields
			? { bibtexExcludedFields: citation.bibtexExcludedFields.split(/[,\s]+/).filter(Boolean) }
			: {}),
		...(supports.indent ? { indent: citation.indent } : {}),
		...(supports.fieldOrder ? { fieldOrder: citation.fieldOrder } : {})
	};
}

export function bibliographyFilename(format: string): string {
	if (format === 'csl') return 'quirebase-citations.txt';
	const extension =
		bibliographyFormats.find((choice) => choice.value === format)?.extension ?? 'json';
	return `quirebase-export.${extension}`;
}

export function writeExportPreferences(
	userId: string,
	preferences: ExportPreferences,
	workspaceId = ''
): boolean {
	try {
		const { style, ...citation } = preferences.citation;
		if (workspaceId) {
			localStorage.setItem(citationStyleKey(userId, workspaceId), style);
		}
		localStorage.setItem(
			exportPreferencesKey(userId),
			JSON.stringify({ schemaVersion: 1, ...preferences, citation })
		);
		return true;
	} catch {
		return false;
	}
}
