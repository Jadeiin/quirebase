import { describe, expect, it } from 'vitest';
import { exportBibliography } from './export.ts';
import { normalizeBibliography } from './normalize.ts';
import type { ExportEnvelope } from './export-types.ts';

const envelope = (fields: Record<string, unknown> = {}): ExportEnvelope => ({
	format: 'csl-json',
	content: null,
	records: [
		{
			id: 'Smith2024',
			'citation-key': 'Smith2024',
			type: 'article-journal',
			title: 'Identifier fidelity',
			DOI: '10.1234/a_b',
			URL: 'https://example.org/a_b?first=one&second=two#part_1',
			...fields
		}
	]
});

describe('bibliography identifier and citation key fidelity', () => {
	it.each([
		['bibtex', 'unicode'],
		['bibtex', 'latex'],
		['biblatex', 'unicode'],
		['biblatex', 'latex'],
		['bibtxt', 'unicode'],
		['bibtxt', 'latex']
	] as const)(
		'retains literal DOI/URL through %s (%s) export and normalization',
		async (format, encoding) => {
			const input = envelope();
			const original = structuredClone(input);
			const result = await exportBibliography(input, { format, encoding });
			expect(result.text).toContain(String(input.records[0].DOI));
			expect(result.text).toContain(String(input.records[0].URL));
			const normalized = await normalizeBibliography({
				text: result.text,
				format: format === 'bibtxt' ? 'bibtxt' : 'bibtex'
			});
			expect(normalized.records).toHaveLength(1);
			expect(normalized.records[0].data).toMatchObject({
				DOI: input.records[0].DOI,
				URL: input.records[0].URL
			});
			expect(normalized.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
			expect(input).toEqual(original);
		}
	);

	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'keeps entity-looking query text literal in %s identifiers',
		async (format) => {
			const input = envelope({ URL: 'https://example.org/a_b?first=&amp;literal=1&other=2' });
			const result = await exportBibliography(input, { format });
			expect(result.text).toContain(String(input.records[0].URL));
			const normalized = await normalizeBibliography({
				text: result.text,
				format: format === 'bibtxt' ? 'bibtxt' : 'bibtex'
			});
			expect(normalized.records[0].data.URL).toBe(input.records[0].URL);
		}
	);

	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'preserves safe identifier punctuation without TeX substitutions in %s',
		async (format) => {
			const input = envelope({
				DOI: '10.1234/a_b%25(c):d&$#~^!',
				URL: 'https://example.org/a_b%25(c)?first=$one&second=two#part_1'
			});
			const result = await exportBibliography(input, { format, encoding: 'latex' });
			const normalized = await normalizeBibliography({
				text: result.text,
				format: format === 'bibtxt' ? 'bibtxt' : 'bibtex'
			});
			expect(normalized.records[0].data).toMatchObject({
				DOI: input.records[0].DOI,
				URL: input.records[0].URL
			});
		}
	);

	it.each(['csl-json', 'yaml'] as const)(
		'allows representable server keys in neutral %s output',
		async (format) => {
			for (const key of ['Smith 2024', 'Smith, {2024}', 'Smith\\2024']) {
				const result = await exportBibliography(envelope({ id: key, 'citation-key': key }), {
					format
				});
				const normalized = await normalizeBibliography({ text: result.text, format });
				expect(normalized.records).toHaveLength(1);
				expect(normalized.records[0]).toMatchObject({
					citation_key: key,
					data: { id: key, 'citation-key': key }
				});
			}
		}
	);

	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'rejects keys that %s cannot safely represent',
		async (format) => {
			for (const key of ['Smith 2024', 'Smith,2024', 'Smith}2024', 'Smith\\2024']) {
				await expect(
					exportBibliography(envelope({ id: key, 'citation-key': key }), { format })
				).rejects.toMatchObject({ code: 'invalid-citation-key' });
			}
		}
	);

	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'rejects unsafe literal identifier payloads in %s without altering them',
		async (format) => {
			for (const fields of [
				{ DOI: '10.1234/a{b' },
				{ URL: 'https://example.org/}\n@article{ghost,title={Ghost}}' },
				{ URL: 'https://example.org/a\\b' },
				{ DOI: '10.1234/a\nb' }
			]) {
				const input = envelope(fields);
				const original = structuredClone(input);
				await expect(exportBibliography(input, { format })).rejects.toMatchObject({
					code: 'unrepresentable-identifier'
				});
				expect(input).toEqual(original);
			}
		}
	);

	it.each(['bibtex', 'biblatex', 'bibtxt'] as const)(
		'preserves Unicode and percent-encoded URLs through %s and normalization',
		async (format) => {
			for (const URL of ['https://example.org/研究', 'https://example.org/a%2Fb']) {
				const result = await exportBibliography(envelope({ URL }), { format });
				expect(result.text).toContain(URL);
				const normalized = await normalizeBibliography({
					text: result.text,
					format: format === 'bibtxt' ? 'bibtxt' : 'bibtex'
				});
				expect(normalized.records).toHaveLength(1);
				expect(normalized.records[0].data.URL).toBe(URL);
			}
		}
	);

	it.each(['ris', 'endnote', 'refworks', 'refer'] as const)(
		'preserves literal identifiers through tagged %s output',
		async (format) => {
			const input = envelope({
				DOI: '10.1234/a_b&amp;literal',
				URL: 'https://example.org/a_b?first=&amp;literal=1&other=2'
			});
			const original = structuredClone(input);
			const result = await exportBibliography(input, { format });
			const normalized = await normalizeBibliography({ text: result.text, format });
			expect(normalized.records).toHaveLength(1);
			if (format === 'refer') {
				for (const key of ['DOI', 'URL']) {
					expect(normalized.records[0].data).not.toHaveProperty(key);
					expect(result.diagnostics).toContainEqual(
						expect.objectContaining({
							code: 'format-limitations',
							message: expect.stringContaining(key)
						})
					);
				}
			} else {
				expect(normalized.records[0].data.URL).toBe(input.records[0].URL);
				expect(normalized.records[0].data.DOI).toBe(input.records[0].DOI);
			}
			expect(input).toEqual(original);
		}
	);

	it.each(['ris', 'endnote', 'refworks'] as const)(
		'rejects tagged %s identifiers that would require folding or trimming',
		async (format) => {
			for (const URL of [
				'https://example.org/a\nb',
				' https://example.org/a',
				'https://example.org/a '
			]) {
				await expect(exportBibliography(envelope({ URL }), { format })).rejects.toMatchObject({
					code: 'unrepresentable-identifier'
				});
			}
		}
	);
});
