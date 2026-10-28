/* eslint-disable lingui/no-unlocalized-strings -- Published bibliography format names are proper names shared with the standalone CLI. */
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
export const MAX_NORMALIZED_BYTES = 10 * 1024 * 1024;
export const MAX_RECORDS = 1000;
export const MAX_DIAGNOSTICS = 2000;

// Import formats are deliberately independent of bibliography export preferences.
export const importFormats = [
	{ value: 'bibtex', label: 'BibTeX / BibLaTeX' },
	{ value: 'bibtxt', label: 'Bib.TXT' },
	{ value: 'ris', label: 'RIS' },
	{ value: 'csl-json', label: 'CSL-JSON' },
	{ value: 'commonmeta', label: 'Commonmeta' },
	{ value: 'bibjson', label: 'BibJSON' },
	{ value: 'cff', label: 'CFF' },
	{ value: 'endnote', label: 'EndNote tagged (.enw)' },
	{ value: 'hayagriva', label: 'Hayagriva' },
	{ value: 'refer', label: 'Refer / BibIX' },
	{ value: 'refworks', label: 'RefWorks' },
	{ value: 'yaml', label: 'YAML' },
	{ value: 'zenodo', label: 'Zenodo JSON' }
] as const;
export type ImportFormat = (typeof importFormats)[number]['value'];
export type NormalizationInput = { text: string; format?: string; filename?: string };
export type NormalizedBibliography = {
	format: 'csl-json' | 'commonmeta';
	records: {
		data: Record<string, unknown>;
		citation_key: string | null;
		row: number;
		source_id: string | null;
	}[];
	diagnostics: {
		row: number | null;
		severity: 'warning' | 'error';
		code: string;
		message: string;
	}[];
	source: { format: string; converter: string; version: string; filename: string | null };
};
export class BibliographyConversionError extends Error {
	readonly code: string;
	constructor(code: string) {
		super(code);
		this.code = code;
		this.name = 'BibliographyConversionError';
	}
}
export type WorkerResponse =
	{ ok: true; result: NormalizedBibliography } | { ok: false; code: string };
