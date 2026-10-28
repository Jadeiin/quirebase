/* eslint-disable lingui/no-unlocalized-strings -- Format names and conversion diagnostics are shared with the standalone CLI. */
export type ExportCapabilities = {
	encoding?: boolean;
	preserveCase?: boolean;
	prettyPrint?: boolean;
	lineEnding?: boolean;
	bibtexExcludedFields?: boolean;
	indent?: boolean;
	fieldOrder?: boolean;
};

const bibtexCapabilities: ExportCapabilities = {
	encoding: true,
	preserveCase: true,
	lineEnding: true,
	bibtexExcludedFields: true,
	indent: true,
	fieldOrder: true
};

export const bibliographyExportFormats = [
	{
		value: 'csl',
		label: 'CSL citation',
		extension: 'txt',
		mediaType: 'text/plain',
		capabilities: {}
	},
	{
		value: 'bibtex',
		label: 'BibTeX',
		extension: 'bib',
		mediaType: 'application/x-bibtex',
		capabilities: bibtexCapabilities
	},
	{
		value: 'biblatex',
		label: 'BibLaTeX',
		extension: 'bib',
		mediaType: 'application/x-bibtex',
		capabilities: bibtexCapabilities
	},
	{
		value: 'bibtxt',
		label: 'Bib.TXT',
		extension: 'txt',
		mediaType: 'text/plain',
		capabilities: bibtexCapabilities
	},
	{
		value: 'ris',
		label: 'RIS',
		extension: 'ris',
		mediaType: 'application/x-research-info-systems',
		capabilities: { lineEnding: true }
	},
	{
		value: 'endnote',
		label: 'EndNote tagged',
		extension: 'enw',
		mediaType: 'text/plain',
		capabilities: { lineEnding: true }
	},
	{
		value: 'refer',
		label: 'Refer / BibIX',
		extension: 'refer',
		mediaType: 'text/plain',
		capabilities: { lineEnding: true }
	},
	{
		value: 'refworks',
		label: 'RefWorks',
		extension: 'txt',
		mediaType: 'text/plain',
		capabilities: { lineEnding: true }
	},
	{
		value: 'hayagriva',
		label: 'Hayagriva',
		extension: 'yml',
		mediaType: 'application/yaml',
		capabilities: { lineEnding: true }
	},
	{
		value: 'yaml',
		label: 'CSL YAML',
		extension: 'yml',
		mediaType: 'application/yaml',
		capabilities: { lineEnding: true }
	},
	{
		value: 'cff',
		label: 'CFF',
		extension: 'cff',
		mediaType: 'application/yaml',
		capabilities: { lineEnding: true }
	},
	{
		value: 'csl-json',
		label: 'CSL-JSON',
		extension: 'json',
		mediaType: 'application/vnd.citationstyles.csl+json',
		capabilities: { prettyPrint: true, lineEnding: true }
	},
	{
		value: 'commonmeta',
		label: 'Commonmeta',
		extension: 'json',
		mediaType: 'application/vnd.commonmeta+json',
		capabilities: { prettyPrint: true, lineEnding: true }
	}
] as const satisfies readonly {
	value: string;
	label: string;
	extension: string;
	mediaType: string;
	capabilities: ExportCapabilities;
}[];

export type ExportFormat = (typeof bibliographyExportFormats)[number]['value'];
export type ExportEnvelope = {
	format: 'csl-json' | 'commonmeta' | 'csl';
	records: Record<string, unknown>[];
	content: string | null;
};
export type ExportWriterOptions = {
	format: ExportFormat;
	encoding?: 'unicode' | 'latex';
	preserveCase?: boolean;
	prettyPrint?: boolean;
	lineEnding?: 'lf' | 'crlf';
	bibtexExcludedFields?: string[];
	indent?: 'tab' | 'two-spaces' | 'four-spaces';
	fieldOrder?: 'source' | 'alphabetical';
};
export type ExportDiagnostic = {
	row: number | null;
	severity: 'warning' | 'error';
	code: string;
	message: string;
};
export type BibliographyExport = {
	text: string;
	filename: string;
	mediaType: string;
	diagnostics: ExportDiagnostic[];
};
export type ExportWorkerRequest = { envelope: ExportEnvelope; writerOptions: ExportWriterOptions };
export type ExportWorkerResponse =
	{ ok: true; result: BibliographyExport } | { ok: false; code: string; message: string };

export class BibliographyExportError extends Error {
	readonly code: string;
	constructor(code: string, message = code) {
		super(message);
		this.code = code;
		this.name = 'BibliographyExportError';
	}
}

export const MAX_EXPORT_BYTES = 32 * 1024 * 1024;
export const MAX_EXPORT_RECORDS = 10_000;
