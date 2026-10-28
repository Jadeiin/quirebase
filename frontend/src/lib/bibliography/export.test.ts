import { plugins } from '@citation-js/core';
import { describe, expect, it } from 'vitest';
import { exportBibliography } from './export.ts';
import {
	MAX_EXPORT_RECORDS,
	type ExportEnvelope,
	type ExportWriterOptions
} from './export-types.ts';

const article = {
	id: 'Stable2024',
	'citation-key': 'Stable2024',
	type: 'article-journal',
	title: '研究 <i>DNA</i> &amp; A_B',
	author: [
		{ literal: 'Acme & Co, R&D' },
		{ family: 'García', given: 'First', 'non-dropping-particle': 'von', suffix: 'Jr' }
	],
	editor: [{ family: 'Editor', given: 'Ada' }],
	issued: { 'date-parts': [[2024, 2, 29]] },
	DOI: '10.1234/paper',
	URL: 'https://example.org/paper',
	'container-title': 'A Journal',
	abstract: 'First line\ncontinued line'
};
const envelope = (records: ExportEnvelope['records'] = [article]): ExportEnvelope => ({
	format: 'csl-json',
	records,
	content: null
});
const parse = (text: string, forceType: string) =>
	plugins.input.chain(text, { forceType, generateGraph: false } as Parameters<
		typeof plugins.input.chain
	>[1]);

describe('shared bibliography writers', () => {
	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'preserves inline math and comparison operators before HTML conversion in %s',
		async (format) => {
			const input = envelope([
				{ ...article, title: String.raw`Energy $E=mc^2$, $\alpha_i$ and $x<y and z>w$` }
			]);
			const original = structuredClone(input);
			const result = await exportBibliography(input, { format, encoding: 'unicode' });
			expect(input).toEqual(original);
			expect(result.text).toContain('$E=mc^2$');
			expect(result.text).toContain(String.raw`$\alpha_i$`);
			expect(result.text).toContain('$x<y and z>w$');
			expect(result.text).not.toContain('\\textdollar{}');
			expect(result.text).not.toContain('\\textasciicircum{}');
			expect(
				parse(result.text, format === 'bibtxt' ? '@bibtxt/text' : '@biblatex/text')
			).toHaveLength(1);
		}
	);

	it('decodes HTML entities inside math and retains LaTeX commands in LaTeX encoding', async () => {
		const result = await exportBibliography(
			envelope([{ ...article, title: String.raw`<i>$\alpha_i$</i> and $x&lt;y and z&gt;w$` }]),
			{ format: 'biblatex', encoding: 'latex' }
		);
		expect(result.text).toContain(String.raw`$\alpha_i$`);
		expect(result.text).toContain('$x<y and z>w$');
		expect(result.text).toContain('\\textit{');
	});

	it('escapes currency dollars rather than treating amounts as inline math', async () => {
		const result = await exportBibliography(
			envelope([{ ...article, title: 'US$5 and CA$10; costs $5 and $10' }]),
			{ format: 'biblatex' }
		);
		expect(result.text.match(/\\textdollar\{\}/g)).toHaveLength(4);
		expect(result.text).not.toContain('$5');
	});

	it('rejects protected math that would make the bibliography structurally unsafe', async () => {
		await expect(
			exportBibliography(envelope([{ ...article, title: String.raw`Malformed $\frac{$` }]), {
				format: 'biblatex'
			})
		).rejects.toMatchObject({ code: 'invalid-writer-output' });
	});

	it('keeps resolved keys, Unicode, roles, rich text and TeX-sensitive corporate names without mutating source', async () => {
		const input = envelope();
		const original = structuredClone(input);
		const result = await exportBibliography(input, {
			format: 'biblatex',
			encoding: 'unicode',
			preserveCase: true,
			indent: 'two-spaces',
			fieldOrder: 'alphabetical'
		});
		expect(input).toEqual(original);
		expect(result.text).toContain('@article{Stable2024,');
		expect(result.text).toContain('author = {{Acme \\& Co, R\\&D} and von García, Jr, First}');
		expect(result.text).toContain('editor = {Editor, Ada}');
		expect(result.text).toContain('研究');
		expect(result.text).toContain('\\textit{');
		expect(result.text).toContain('\\textunderscore{}');
		expect(result.text).not.toMatch(/QBX[a-z0-9]+X/);
		expect(parse(result.text, '@biblatex/text')[0]).toMatchObject({
			id: 'Stable2024',
			DOI: article.DOI,
			editor: article.editor,
			issued: article.issued
		});
	});

	it('encodes LaTeX diacritics and retains unmapped Unicode with a diagnostic', async () => {
		const result = await exportBibliography(envelope(), { format: 'biblatex', encoding: 'latex' });
		expect(result.text).toContain("Garc{\\' i}a");
		expect(result.text).toContain('研究');
		expect(result.diagnostics).toContainEqual(
			expect.objectContaining({ code: 'latex-unmapped-unicode' })
		);
		const unicode = await exportBibliography(envelope(), {
			format: 'biblatex',
			encoding: 'unicode'
		});
		expect(unicode.text).toContain('García');
	});

	it('escapes and groups family-only names instead of splitting a literal and into authors', async () => {
		const input: ExportEnvelope = {
			format: 'csl-json',
			content: null,
			records: [{ ...article, author: [{ family: 'Research and Development & Team' }] }]
		};
		const result = await exportBibliography(input, { format: 'biblatex' });
		expect(result.text).toContain('author = {{Research and Development \\& Team}}');
		expect(parse(result.text, '@biblatex/text')[0].author).toEqual([
			{ family: 'Research and Development & Team' }
		]);
	});

	it('escapes unbalanced braces and raw backslashes in display text without manufacturing entries', async () => {
		const input = envelope([
			{
				...article,
				title: 'Unmatched { brace, C:\\papers\\x and } close',
				URL: 'https://example.org/a_b?first=one&second=two'
			}
		]);
		const result = await exportBibliography(input, { format: 'biblatex' });
		expect(parse(result.text, '@biblatex/text')).toHaveLength(1);
		expect(result.text).toContain('\\textbackslash{}');
		expect(parse(result.text, '@biblatex/text')[0].URL).toBe(input.records[0].URL);
	});

	it('filters native fields and exposes stable indentation, ordering and CRLF', async () => {
		const result = await exportBibliography(envelope(), {
			format: 'biblatex',
			bibtexExcludedFields: ['ABSTRACT'],
			fieldOrder: 'alphabetical',
			indent: 'four-spaces',
			lineEnding: 'crlf'
		});
		expect(result.text).not.toContain('abstract =');
		expect(result.text).toContain('\r\n    author =');
		expect(result.text.replaceAll('\r\n', '')).not.toContain('\n');
		expect(result.text.indexOf('author =')).toBeLessThan(result.text.indexOf('title ='));
	});

	it.each(['ris', 'endnote', 'refworks'] as const)(
		'retains editors and name particles and folds unsafe multiline values for %s',
		async (format) => {
			const result = await exportBibliography(
				envelope([{ ...article, abstract: 'First\nER  -\nTY  - JOUR\ncontinued' }]),
				{ format }
			);
			expect(result.text).toContain('von García');
			expect(result.text).toContain('Editor, Ada');
			expect(result.text).toContain('First ER - TY - JOUR continued');
			expect(result.text).not.toContain('<i>');
			if (format === 'ris') expect(result.text.match(/^TY {2}- /gm)).toHaveLength(1);
			expect(result.diagnostics).toContainEqual(
				expect.objectContaining({ code: 'name-structure' })
			);
		}
	);

	it('reports limited Refer fields and richer-type loss instead of silently changing metadata', async () => {
		const refer = await exportBibliography(envelope(), { format: 'refer' });
		expect(refer.diagnostics).toContainEqual(
			expect.objectContaining({
				code: 'format-limitations',
				message: expect.stringContaining('DOI')
			})
		);
		const bibtex = await exportBibliography(envelope([{ ...article, type: 'dataset' }]), {
			format: 'bibtex'
		});
		expect(bibtex.diagnostics).toContainEqual(expect.objectContaining({ code: 'type-converted' }));
		const refworks = await exportBibliography(envelope([{ ...article, page: '1-2, 4-5' }]), {
			format: 'refworks'
		});
		expect(refworks.diagnostics).toContainEqual(
			expect.objectContaining({ code: 'field-converted', message: expect.stringContaining('page') })
		);
	});

	it('guards Hayagriva keys and diagnoses its dataset mapping and name-reader issue', async () => {
		await expect(
			exportBibliography(envelope([article, article]), { format: 'hayagriva' })
		).rejects.toMatchObject({ code: 'invalid-citation-key' });
		await expect(
			exportBibliography(envelope([{ ...article, id: '__proto__', 'citation-key': '__proto__' }]), {
				format: 'hayagriva'
			})
		).rejects.toMatchObject({ code: 'invalid-citation-key' });
		const result = await exportBibliography(envelope([{ ...article, type: 'dataset' }]), {
			format: 'hayagriva'
		});
		expect(result.text).toContain('Stable2024:');
		expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'type-converted' }));
		expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'name-structure' }));
	});

	it('preserves server order for integer-shaped Hayagriva keys and associates diagnostics by key', async () => {
		const records = [
			{ ...article, id: '10', 'citation-key': '10', title: 'The tenth record', version: '1.2' },
			{
				...article,
				id: '2',
				'citation-key': '2',
				title: 'The second record',
				issued: { 'date-parts': [[2025]] }
			}
		];
		const result = await exportBibliography(envelope(records), { format: 'hayagriva' });
		expect(result.text.indexOf('The tenth record')).toBeLessThan(
			result.text.indexOf('The second record')
		);
		expect(result.diagnostics).toContainEqual(
			expect.objectContaining({
				row: 1,
				code: 'format-limitations',
				message: expect.stringContaining('version')
			})
		);
		expect(result.diagnostics.filter((diagnostic) => diagnostic.code === 'date-converted')).toEqual(
			[]
		);
	});

	it('preserves CSL metadata in YAML and JSON and Commonmeta nested snapshots in native JSON', async () => {
		const yaml = await exportBibliography(envelope(), { format: 'yaml' });
		expect(yaml.text).toContain('citation-key: Stable2024');
		expect(yaml.text).toContain('literal: Acme & Co, R&D');
		const json = await exportBibliography(envelope(), { format: 'csl-json', prettyPrint: false });
		expect(JSON.parse(json.text)).toEqual([article]);
		expect(json.text.trim()).not.toContain('\n');
		const work = {
			id: 'https://doi.org/10.1234/work',
			type: 'JournalArticle',
			title: 'A work',
			funding: [{ name: 'Fund', award: { id: 'award' } }]
		};
		const commonmeta = await exportBibliography(
			{ format: 'commonmeta', records: [work], content: null },
			{ format: 'commonmeta' }
		);
		expect(JSON.parse(commonmeta.text)).toEqual([work]);
	});

	it('restricts CFF to one software/dataset and never invents missing release-date parts', async () => {
		await expect(exportBibliography(envelope(), { format: 'cff' })).rejects.toMatchObject({
			code: 'cff-requires-single-software-or-dataset'
		});
		const result = await exportBibliography(
			envelope([{ ...article, type: 'software', issued: { 'date-parts': [[2024, 2]] } }]),
			{ format: 'cff' }
		);
		expect(result.text).toContain('type: software');
		expect(result.text).not.toContain('date-released:');
		expect(result.diagnostics).toContainEqual(
			expect.objectContaining({ code: 'partial-date-omitted' })
		);
		expect(result.diagnostics).toContainEqual(
			expect.objectContaining({ code: 'citation-key-omitted' })
		);
	});

	it.each(['ris', 'endnote', 'refer', 'refworks'] as const)(
		'preserves long resolved keys without truncation in %s',
		async (format) => {
			const records = ['abcdefghijklmnopqrst-A', 'abcdefghijklmnopqrst-B'].map((key) => ({
				...article,
				id: key,
				'citation-key': key
			}));
			const result = await exportBibliography(envelope(records), { format });
			expect(result.text).toContain(records[0].id);
			expect(result.text).toContain(records[1].id);
			const forceType = {
				ris: '@ris/file',
				endnote: '@enw/file',
				refer: '@refer/file',
				refworks: '@refworks/file'
			}[format];
			expect(
				parse(result.text, forceType).map((record) => record['citation-key'] ?? record.id)
			).toEqual(records.map((record) => record.id));
		}
	);

	it('rejects invalid envelopes, identity changes, required-field exclusions and unsupported options', async () => {
		for (const input of [
			{ ...envelope(), format: 'bibtex' },
			{ ...envelope(), content: 'raw text' },
			envelope([{ ...article, id: '' }]),
			envelope([{ ...article, 'citation-key': 'Other' }])
		]) {
			await expect(
				exportBibliography(input as ExportEnvelope, { format: 'bibtex' })
			).rejects.toBeInstanceOf(Error);
		}
		for (const options of [
			{ format: 'bibtex', bibtexExcludedFields: ['ID'] },
			{ format: 'ris', encoding: 'latex' },
			{ format: 'bibtex', unknown: true },
			{ format: 'ris', risDialect: 'old' }
		]) {
			await expect(
				exportBibliography(envelope(), options as ExportWriterOptions)
			).rejects.toMatchObject({ code: 'invalid-options' });
		}
		await expect(exportBibliography(envelope(), { format: 'commonmeta' })).rejects.toMatchObject({
			code: 'source-format-mismatch'
		});
	});

	it('allows libraries above the import limit and explains the conversion batch limit', async () => {
		const records = Array.from({ length: 1001 }, (_, i) => ({
			...article,
			id: `key${i}`,
			'citation-key': `key${i}`
		}));
		const result = await exportBibliography(envelope(records), {
			format: 'csl-json',
			prettyPrint: false
		});
		expect(JSON.parse(result.text)).toHaveLength(1001);
		await expect(
			exportBibliography(envelope(Array(MAX_EXPORT_RECORDS + 1).fill(article)), {
				format: 'csl-json'
			})
		).rejects.toMatchObject({
			code: 'export-too-large',
			message: expect.stringContaining('smaller batches')
		});
	});

	it('passes server-rendered CSL through exactly', async () => {
		const result = await exportBibliography(
			{ format: 'csl', records: [], content: 'Rendered citation.' },
			{ format: 'csl' }
		);
		expect(result.text).toBe('Rendered citation.');
		expect(result.filename).toBe('quirebase-citations.txt');
	});
});
