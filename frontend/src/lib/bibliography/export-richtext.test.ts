import { plugins } from '@citation-js/core';
import { describe, expect, it } from 'vitest';
import { exportBibliography } from './export.ts';
import { normalizeBibliography } from './normalize.ts';
import type { ExportEnvelope } from './export-types.ts';

function envelope(title: string): ExportEnvelope {
	return {
		format: 'csl-json',
		content: null,
		records: [{ id: 'Study2024', 'citation-key': 'Study2024', type: 'article-journal', title }]
	};
}

function parse(text: string, forceType: string) {
	return plugins.input.chain(text, { forceType, generateGraph: false } as Parameters<
		typeof plugins.input.chain
	>[1]);
}

describe('bibliography rich-text fidelity', () => {
	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'keeps escaped HTML tags literal in %s',
		async (format) => {
			for (const title of ['Use &lt;i&gt; in HTML', 'Use &lt;i&gt;literal&lt;/i&gt; in HTML']) {
				const input = envelope(title);
				const original = structuredClone(input);
				const result = await exportBibliography(input, { format });
				expect(input).toEqual(original);
				expect(result.text).not.toContain('\\textit{');
				expect(result.text).toContain('\\textless{}i\\textgreater{}');
				expect(
					parse(result.text, format === 'bibtxt' ? '@bibtxt/text' : '@biblatex/text')
				).toHaveLength(1);
				const normalized = await normalizeBibliography({
					text: result.text,
					format: format === 'bibtxt' ? 'bibtxt' : 'bibtex'
				});
				expect(normalized.records[0].data.title).toBe(title);
			}
		}
	);

	it.each(['ris', 'endnote', 'refer', 'refworks'] as const)(
		'keeps literal tags and entities visible after %s plaintext roundtrip',
		async (format) => {
			const result = await exportBibliography(
				envelope('<i>actual emphasis</i> with &lt;i&gt;literal&lt;/i&gt; and &amp;alpha;'),
				{ format }
			);
			const normalized = await normalizeBibliography({ text: result.text, format });
			expect(normalized.records[0].data.title).toBe(
				'actual emphasis with &lt;i&gt;literal&lt;/i&gt; and &amp;alpha;'
			);
		}
	);

	it.each([
		['bibtex', 'unicode'],
		['bibtex', 'latex'],
		['biblatex', 'unicode'],
		['biblatex', 'latex'],
		['bibtxt', 'unicode'],
		['bibtxt', 'latex']
	] as const)(
		'retains literal tags alongside real formatting in %s (%s)',
		async (format, encoding) => {
			const title = '<i>actual emphasis</i> with &lt;i&gt;literal&lt;/i&gt; and &amp;alpha;';
			const result = await exportBibliography(envelope(title), { format, encoding });
			expect(result.text).toContain('\\textit{actual emphasis}');
			expect(result.text).toContain('\\textless{}i\\textgreater{}');
			const normalized = await normalizeBibliography({
				text: result.text,
				format: format === 'bibtxt' ? 'bibtxt' : 'bibtex'
			});
			expect(normalized.records[0].data.title).toBe(title);
		}
	);

	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'decodes named entities for LaTeX %s output',
		async (format) => {
			const result = await exportBibliography(
				envelope('&alpha;-decay &ndash; theory &NotEqualTilde; &amp;alpha;'),
				{ format, encoding: 'latex' }
			);
			expect(result.text).toContain('\\alpha');
			expect(
				parse(result.text, format === 'bibtxt' ? '@bibtxt/text' : '@biblatex/text')[0].title
			).toBe('α-decay – theory ≂̸ &alpha;');
		}
	);

	it.each(['bibtex', 'biblatex', 'bibtxt', 'ris', 'endnote', 'refer', 'refworks'] as const)(
		'decodes scholarly HTML entities once in %s',
		async (format) => {
			const result = await exportBibliography(
				envelope('&alpha;-decay &ndash; theory &NotEqualTilde; &amp;alpha;'),
				{
					format,
					...(['bibtex', 'biblatex', 'bibtxt'].includes(format)
						? { encoding: 'unicode' as const }
						: {})
				}
			);
			const forceType = {
				bibtex: '@biblatex/text',
				biblatex: '@biblatex/text',
				bibtxt: '@bibtxt/text',
				ris: '@ris/file',
				endnote: '@enw/file',
				refer: '@refer/file',
				refworks: '@refworks/file'
			}[format];
			expect(parse(result.text, forceType)[0].title).toBe('α-decay – theory ≂̸ &alpha;');
			const normalized = await normalizeBibliography({
				text: result.text,
				format: format === 'bibtxt' ? 'bibtxt' : format === 'biblatex' ? 'bibtex' : format
			});
			expect(normalized.records[0].data.title).toBe('α-decay – theory ≂̸ &amp;alpha;');
		}
	);
});
