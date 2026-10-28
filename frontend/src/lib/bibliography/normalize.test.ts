import { describe, expect, it } from 'vitest';
import { plugins } from '@citation-js/core';
import { bibtexEntriesToCsl } from './bibtex-reader.ts';
import { normalizeBibliography } from './normalize.ts';
import { plainCslText, refworksToCsl } from './tagged-reader.ts';
import { MAX_RECORDS, MAX_SOURCE_BYTES } from './types.ts';

const normalize = (text: string, format = 'auto') => normalizeBibliography({ text, format });

describe('local bibliography normalization', () => {
	it('preserves organization names, particles, suffixes, citation keys and rich text', async () => {
		const result = await normalize(String.raw`@article{StableKey2024,
 title = {A \textit{DNA} study and {RNA}},
 author = {{Acme, Research and Development} and von Last, Jr, First},
 editor = {Editor, Ada}, year = {2024}, doi = {10.1234/dna.2024},
 file = {files/paper.pdf}, x_custom = {keep me}
}`);
		expect(result.records[0]).toMatchObject({
			row: 1,
			source_id: 'StableKey2024',
			citation_key: 'StableKey2024',
			data: {
				title: 'A <i>DNA</i> study and RNA',
				author: [
					{ literal: 'Acme, Research and Development' },
					{ family: 'Last', given: 'First', 'non-dropping-particle': 'von', suffix: 'Jr' }
				],
				editor: [{ given: 'Ada', family: 'Editor' }]
			}
		});
		expect(result.records[0].data).not.toHaveProperty('_graph');
		expect(result.diagnostics.map((entry) => entry.code)).toEqual([
			'unmapped-fields',
			'attachment-not-imported',
			'rich-text-converted'
		]);
		expect(result.diagnostics[0].message).toContain('x_custom');
	});

	it('isolates malformed BibTeX entries and retains original record numbers', async () => {
		const result = await normalize(
			'@article{good,title={Valid one},year={2024}}\n@article{broken,title= }\n@article{last,title={Valid last},year={2025}}'
		);
		expect(result.records.map((entry) => [entry.row, entry.citation_key])).toEqual([
			[1, 'good'],
			[3, 'last']
		]);
		expect(result.diagnostics).toEqual([
			expect.objectContaining({ row: 2, severity: 'error', code: 'parse-error' })
		]);
	});

	it.each([
		'@string{bad = }',
		'@preamble{}',
		'@string{bad = "Missing close',
		'@preamble{"Missing close'
	])('isolates a malformed BibTeX declaration: %s', async (declaration) => {
		const result = await normalize(
			`${declaration}\n@article{first,title={First}}\n@article{last,title={Last}}`
		);
		expect(result.records.map((entry) => [entry.row, entry.citation_key])).toEqual([
			[1, 'first'],
			[2, 'last']
		]);
		expect(result.diagnostics).toEqual([
			expect.objectContaining({ row: null, severity: 'error', code: 'parse-error' })
		]);
		expect(result.diagnostics[0].message).toMatch(/declaration/i);
	});

	it('retains valid shared macros and crossrefs after a malformed declaration', async () => {
		const result = await normalize(
			'@string{journalname = "A Journal"}\n@string{bad = }\n@preamble{"A valid preamble"}\n@article{child,title={Child},journal=journalname,crossref={parent}}\n@proceedings{parent,title={Proceedings},year={2024}}'
		);
		expect(result.records.map((entry) => [entry.row, entry.citation_key])).toEqual([
			[1, 'child'],
			[2, 'parent']
		]);
		expect(result.records[0].data).toMatchObject({
			'container-title': 'A Journal',
			issued: { 'date-parts': [[2024]] }
		});
		expect(result.diagnostics).toEqual([
			expect.objectContaining({ row: null, severity: 'error', code: 'parse-error' })
		]);
	});

	it.each([
		'% @article{ghost,title={Ghost}}\n@article{real,title={Real}}',
		'@comment ignored @article{ghost,title={Ghost}}\n@article{real,title={Real}}',
		'@comment{\n@article{ghost,title={Ghost}}\n}\n@article{real,title={Real}}',
		'@article{real,title={Documentation\n@article{example,title={Example}}\nMore documentation}}',
		'@article{real,title="Documentation\n@article{example,title={Example}}\nMore documentation"}'
	])('never turns comments or examples inside valid BibTeX values into records', async (text) => {
		const result = await normalize(text);
		expect(result.records.map((entry) => entry.citation_key)).toEqual(['real']);
		expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
	});

	it.each([
		[{ type: 'NotAType' }, { id: 'valid', type: 'book', title: 'Valid' }],
		[{ type: 'unknown' }, { id: 'urn:uuid:valid', type: 'Book', title: 'Valid' }]
	])('ignores unknown type discriminators when detecting a JSON batch', async (...entries) => {
		const result = await normalize(JSON.stringify(entries));
		expect(result.format).toBe(entries[1].type === 'Book' ? 'commonmeta' : 'csl-json');
		expect(result.records).toHaveLength(2);
	});

	it('requires an explicit choice for mixed known JSON formats', async () => {
		await expect(
			normalize(JSON.stringify([{ type: 'Book' }, { type: 'book' }]))
		).rejects.toMatchObject({ code: 'unrecognized-format' });
	});

	it('detects CFF and CSL YAML before BibTeX examples in multiline strings', async () => {
		const cff = await normalize(
			'cff-version: 1.2.0\ntype: software\ntitle: Real software\nmessage: |\n  Please cite this as:\n  @article{example,title={A citation example}}\nauthors:\n  - family-names: Smith\n    given-names: Jane'
		);
		expect(cff.source.format).toBe('cff');
		expect(cff.records.map((entry) => entry.data.title)).toEqual(['Real software']);
		const yaml = await normalize(
			'- id: real\n  type: article-journal\n  title: Real article\n  abstract: |\n    @article{example,title={A citation example}}'
		);
		expect(yaml.source.format).toBe('yaml');
		expect(yaml.records.map((entry) => entry.data.title)).toEqual(['Real article']);
	});

	it.each([
		'@article{bad,title={Documentation\n@article{ghost,title={Ghost}}\nMore documentation}, year= }\n@article{real,title={Real}}',
		'@article{bad,title="Documentation\n@article{ghost,title={Ghost}}\nMore documentation", year= }\n@article{real,title={Real}}'
	])('does not recover nested examples from a closed entry with invalid syntax', async (text) => {
		const result = await normalize(text);
		expect(result.records.map((entry) => [entry.citation_key, entry.row])).toEqual([['real', 2]]);
		expect(result.diagnostics).toEqual([expect.objectContaining({ row: 1, code: 'parse-error' })]);
	});

	it('recovers after an unmatched brace and does not erase valid neighbours', async () => {
		const result = await normalize(
			'@article{first,title={First}}\n@article{broken,title={Missing close\n@article{last,title={Last}}'
		);
		expect(result.records.map((entry) => entry.citation_key)).toEqual(['first', 'last']);
		expect(result.diagnostics[0]).toMatchObject({ row: 2, severity: 'error' });
	});

	it('retains shared string macros and cross references through plugin conversion', async () => {
		const result = await normalize(
			'% bibliography export\n@string{journalname = "A Journal"}\n@article{child,title={Child},journal=journalname,crossref={parent}}\n@proceedings{parent,title={Proceedings},year={2024}}'
		);
		expect(result.records).toHaveLength(2);
		expect(result.records[0].data).toMatchObject({
			'container-title': 'A Journal',
			issued: { 'date-parts': [[2024]] }
		});
		expect(result.diagnostics).toEqual([]);
	});

	it.each([
		'https://example.test/a%2Fb?q=a%26b#part%2Ftwo',
		'https://example.test/a?first=1&amp;second=2',
		'https://example.test/a_b?name=c_d&other=e_f',
		'https://example.test/研究?q=文献&lang=zh'
	])('preserves a verbatim BibTeX URL: %s', async (url) => {
		const result = await normalize(
			`@article{VerbatimKey,title={A title},url={${url}},doi={10.1234/a_b%2Fc}}`
		);
		expect(result.records[0]).toMatchObject({
			source_id: 'VerbatimKey',
			citation_key: 'VerbatimKey',
			data: { URL: url, DOI: '10.1234/a_b%2Fc' }
		});
		expect(result.diagnostics).toEqual([]);
	});

	it('preserves a macro-expanded URL alongside native crossref inheritance', async () => {
		const url = 'https://example.test/a%2Fb?name=c_d&amp;other=e_f';
		const result = await normalize(
			`@string{referenceurl = "${url}"}\n@inproceedings{child,title={Child},url=referenceurl,crossref={parent}}\n@proceedings{parent,title={Proceedings},year={2024},url={https://example.test/parent}}`
		);
		expect(result.records.map((entry) => entry.citation_key)).toEqual(['child', 'parent']);
		expect(result.records[0].data).toMatchObject({
			URL: url,
			'container-title': 'Proceedings',
			issued: { 'date-parts': [[2024]] }
		});
		expect(result.records[1].data.URL).toBe('https://example.test/parent');
		expect(result.diagnostics).toEqual([]);
	});

	it.each([
		'https://example.org/a?x=1&y=2',
		'https://example.org/a?x=1&amp;y=2',
		'https://example.org/研究%2Fpart?name=a_b&other=c_d'
	])(
		'retains native howpublished-to-URL projection without escaping identifiers: %s',
		async (url) => {
			const result = await normalize(`@misc{K,title={A title & detail},howpublished={${url}}}`);
			expect(result.records[0].data).toMatchObject({
				title: 'A title &amp; detail',
				URL: url
			});
		}
	);

	it('retains inherited howpublished URLs through native crossrefs', async () => {
		const url = 'https://example.org/a%2Fb?x=1&amp;y=2';
		const result = await normalize(
			`@misc{child,title={Child},crossref={parent}}\n@misc{parent,title={Parent},howpublished={${url}}}`
		);
		expect(result.records.map((entry) => entry.data.URL)).toEqual([url, url]);
	});

	it('keeps rich literal markers distinct from identical-looking verbatim URI values', async () => {
		const result = await normalize('@misc{K,title={<},url={&lt;}}');
		expect(result.records[0].data).toMatchObject({ title: '&lt;', URL: '&lt;' });
	});

	it('preserves an inherited URL and literal title through native crossrefs', async () => {
		const url = 'https://example.test/研究%2Fpart?name=a_b&amp;other=c_d';
		const result = await normalize(
			`@string{referenceurl = "${url}"}\n@inproceedings{child,title={Child},crossref={parent}}\n@proceedings{parent,title={A <i>literal</i> & title},year={2024},url=referenceurl}`
		);
		expect(result.records[0].data).toMatchObject({
			URL: url,
			'container-title': 'A &lt;i&gt;literal&lt;/i&gt; &amp; title',
			issued: { 'date-parts': [[2024]] }
		});
		expect(result.records[1].data).toMatchObject({
			URL: url,
			title: 'A &lt;i&gt;literal&lt;/i&gt; &amp; title'
		});
	});

	it('keeps literal tags distinct from native TeX formatting', async () => {
		const result = await normalize(
			String.raw`@article{literal,title={\textit{Real italics} and \textless{}i\textgreater{}literal\textless{}/i\textgreater{} \& <b>raw</b> &amp;},abstract={An <i>example</i> & detail}}`
		);
		expect(result.records[0].data).toMatchObject({
			title:
				'<i>Real italics</i> and &lt;i&gt;literal&lt;/i&gt; &amp; &lt;b&gt;raw&lt;/b&gt; &amp;amp;',
			abstract: 'An &lt;i&gt;example&lt;/i&gt; &amp; detail'
		});
	});

	it('does not treat a double backslash as an escaped literal command', async () => {
		const result = await normalize(
			String.raw`@article{literal,title={\\textless{}i\\textgreater{} and \textit{Real}}}`
		);
		expect(result.records[0].data.title).toBe(String.raw`\\textlessi\\textgreater and <i>Real</i>`);
	});

	it('retains native entry keys and name parsing while protecting display values', async () => {
		const result = await normalize(
			String.raw`@inproceedings{child<key>,title={Child},crossref={parent<key>}}
@proceedings{parent<key>,title={A <i>literal</i>},author={{A <i>Literal Name</i>}},year={2024}}`
		);
		expect(result.records.map((entry) => [entry.source_id, entry.citation_key])).toEqual([
			['child<key>', 'child<key>'],
			['parent<key>', 'parent<key>']
		]);
		expect(result.records[0].data).toMatchObject({
			'container-title': 'A &lt;i&gt;literal&lt;/i&gt;',
			issued: { 'date-parts': [[2024]] }
		});
		expect(result.records[1].data.author).toEqual([{ literal: 'A <i>Literal Name</i>' }]);
	});

	it('does not mutate native source entries or global plugin configuration', async () => {
		await import('@citation-js/plugin-bibtex');
		const entries = plugins.input.data(
			String.raw`@article{original,title={\textit{Real} <i>literal</i> &},url={https://example.test/a%2Fb?name=a_b&amp;c=d}}`,
			'@biblatex/text'
		);
		const original = structuredClone(entries);
		const config = structuredClone(plugins.config.get('@bibtex').constants.commands);
		const converted = bibtexEntriesToCsl(entries);
		expect(converted[0]).toMatchObject({
			title: '<i>Real</i> &lt;i&gt;literal&lt;/i&gt; &amp;',
			URL: 'https://example.test/a%2Fb?name=a_b&amp;c=d'
		});
		expect(entries).toEqual(original);
		expect(plugins.config.get('@bibtex').constants.commands).toEqual(config);
	});

	it('preserves mixed RIS ED/A2 editors, hyphens, keywords and abstract continuations', async () => {
		const result = await normalize(
			'TY  - JOUR\nID  - StableRIS2024\nTI  - Long-term DNA study\nED  - Editor, Ada\nA2  - Other, Ann\nN2  - First line\n  continued line\nKW  - molecular biology\nDO  - 10.1234/dna.2024\nPY  - 2024\nER  -'
		);
		expect(result.records[0]).toMatchObject({
			source_id: 'StableRIS2024',
			citation_key: null,
			data: {
				title: 'Long-term DNA study',
				keyword: 'molecular biology',
				abstract: 'First line continued line',
				editor: [
					{ family: 'Other', given: 'Ann' },
					{ family: 'Editor', given: 'Ada' }
				]
			}
		});
	});

	it.each([
		[
			'ris',
			'TY  - JOUR\nTI  - Literal <i>tag</i> &alpha; & detail\nAU  - Entity&amp;, Ada\nUR  - https://example.test/a?x=1&amp;y=2\nER  -'
		],
		[
			'endnote',
			'%0 Journal Article\n%T Literal <i>tag</i> &alpha; & detail\n%A Entity&amp;, Ada\n%U https://example.test/a?x=1&amp;y=2'
		],
		['refer', '%T Literal <i>tag</i> &alpha; & detail\n%A Ada Entity&amp;\n%J Journal'],
		[
			'refworks',
			'RT Journal Article\nT1 Literal <i>tag</i> &alpha; & detail\nA1 Entity&amp;, Ada\nUR https://example.test/a?x=1&amp;y=2'
		]
	])(
		'preserves literal tagged-format text from %s without escaping names or URLs',
		async (format, text) => {
			const result = await normalize(text, format);
			expect(result.records[0].data.title).toBe(
				'Literal &lt;i&gt;tag&lt;/i&gt; &amp;alpha; &amp; detail'
			);
			expect(result.records[0].data.author).toEqual([{ family: 'Entity&amp;', given: 'Ada' }]);
			if (format !== 'refer')
				expect(result.records[0].data.URL).toBe('https://example.test/a?x=1&amp;y=2');
		}
	);

	it('escapes only declared CSL rich-text fields without mutating tagged source records', () => {
		const record = Object.freeze({
			id: 'source<key>&amp;',
			'citation-key': 'source<key>&amp;',
			type: 'book',
			title: '<i>Title</i> &alpha;',
			'container-title-short': 'Journal <b>short</b>',
			'original-title': 'Original & detail',
			abstract: '<abstract> & detail',
			annote: 'An & annotation',
			note: '&lt;literal&gt;',
			author: [{ literal: 'Entity&amp; <i>Name</i>' }],
			DOI: '10.1234/a_b&x',
			URL: 'https://example.test/a?x=1&amp;y=2',
			publisher: 'Publisher &amp; <plain>',
			keyword: 'Tag & <plain>'
		});
		const original = structuredClone(record);
		expect(plainCslText([record])).toEqual([
			{
				...record,
				title: '&lt;i&gt;Title&lt;/i&gt; &amp;alpha;',
				'container-title-short': 'Journal &lt;b&gt;short&lt;/b&gt;',
				'original-title': 'Original &amp; detail',
				abstract: '&lt;abstract&gt; &amp; detail',
				annote: 'An &amp; annotation',
				note: '&amp;lt;literal&amp;gt;'
			}
		]);
		expect(record).toEqual(original);
	});

	it('retains native RefWorks formatting tokens alongside literal tags and entity-looking values', async () => {
		const result = await normalize(
			'RT Journal Article\nID Native<key>&amp;\nT1 0RW1S34RfeSDcfkexd09rT2Real italics1RW1S34RfeSDcfkexd09rT2 and <i>literal</i> &alpha;\nAB 0RW1S34RfeSDcfkexd09rT0Real bold1RW1S34RfeSDcfkexd09rT0 &amp;\nA1 Entity&amp;, Ada\nUR https://example.test/a?x=1&amp;y=2',
			'refworks'
		);
		expect(result.records[0]).toMatchObject({
			data: {
				id: 'Native<key>&amp;',
				title: '<i>Real italics</i> and &lt;i&gt;literal&lt;/i&gt; &amp;alpha;',
				abstract: '<b>Real bold</b> &amp;amp;',
				author: [{ family: 'Entity&amp;', given: 'Ada' }],
				URL: 'https://example.test/a?x=1&amp;y=2'
			}
		});
	});

	it('does not mutate RefWorks fields or repeatedly decode their original entities', async () => {
		await import('@citation-js/plugin-refworks');
		const entries = plugins.input.data(
			'RT Journal Article\nT1 Literal &lt;i&gt; &alpha;\nA1 Entity&amp;lt;, Ada\nUR https://example.test/a?x=1&amp;amp;y=2',
			'@refworks/file'
		);
		const original = structuredClone(entries);
		expect(refworksToCsl(entries[0])[0]).toMatchObject({
			title: 'Literal &amp;lt;i&amp;gt; &amp;alpha;',
			author: [{ family: 'Entity&amp;lt;', given: 'Ada' }],
			URL: 'https://example.test/a?x=1&amp;amp;y=2'
		});
		expect(entries).toEqual(original);
	});

	it('does not infer a Citation Key from a CSL source id', async () => {
		const result = await normalize(
			JSON.stringify([
				{ id: 'source-id', type: 'article-journal', title: 'A title' },
				{ id: 'another-id', 'citation-key': 'ExplicitKey', type: 'book', title: 'A book' }
			])
		);
		expect(result.records.map((entry) => [entry.source_id, entry.citation_key])).toEqual([
			['source-id', null],
			['another-id', 'ExplicitKey']
		]);
	});

	it('preserves native Commonmeta without a CSL conversion', async () => {
		const work = {
			id: 'https://doi.org/10.1234/example',
			type: 'Dataset',
			title: 'A dataset',
			version: '2'
		};
		const result = await normalize(JSON.stringify(work));
		expect(result).toMatchObject({
			format: 'commonmeta',
			source: { format: 'commonmeta' },
			records: [{ data: work, citation_key: null }]
		});
	});

	it.each([
		['bibtxt', '[StableKey]\ntitle: Sample title\nauthor: Smith, Jane\nyear: 2024'],
		['endnote', '%0 Journal Article\n%T Sample title\n%A Smith, Jane\n%D 2024'],
		['refer', '%A Jane Smith\n%T Sample title\n%J Journal\n%D 2024'],
		['refworks', 'RT Journal Article\nT1 Sample title\nA1 Smith, Jane\nYR 2024'],
		[
			'bibjson',
			JSON.stringify({
				type: 'article',
				title: 'Sample title',
				author: [{ name: 'Smith, Jane' }],
				year: 2024
			})
		],
		[
			'cff',
			'cff-version: 1.2.0\ntitle: Sample title\nmessage: Please cite this\ntype: software\nauthors:\n  - family-names: Smith\n    given-names: Jane'
		],
		[
			'hayagriva',
			'stable-key:\n  type: article\n  title: Sample title\n  author: Smith, Jane\n  date: 2024\n  parent:\n    type: periodical\n    title: Journal'
		],
		[
			'yaml',
			'- id: stable-key\n  type: article-journal\n  title: Sample title\n  author:\n    - family: Smith\n      given: Jane'
		],
		[
			'zenodo',
			JSON.stringify({
				upload_type: 'publication',
				publication_type: 'article',
				title: 'Sample title',
				creators: [{ name: 'Smith, Jane' }],
				publication_date: '2024-01-01'
			})
		]
	])('converts local %s input with its Citation.js plugin', async (format, text) => {
		const result = await normalize(text, format);
		expect(result.records).toHaveLength(1);
		expect(result.records[0].data).toMatchObject({ title: 'Sample title' });
		expect(result.records[0].data).toHaveProperty('id');
		expect(result.source).toMatchObject({ format, converter: 'Citation.js', version: '0.9.0' });
		expect(JSON.stringify(result.records)).not.toContain('_graph');
	});

	it('returns errors for invalid JSON records while retaining valid records', async () => {
		const result = await normalize(
			JSON.stringify([
				{ id: 'first', type: 'book', title: 'First' },
				null,
				{ id: 'last', type: 'book', title: 'Last' }
			])
		);
		expect(result.records.map((entry) => entry.row)).toEqual([1, 3]);
		expect(result.diagnostics).toEqual([expect.objectContaining({ row: 2, severity: 'error' })]);
	});

	it('reports unknown BibLaTeX reference types rather than silently accepting a fallback', async () => {
		const result = await normalize('@unknown{key,title={Sample title}}');
		expect(result.diagnostics).toContainEqual(
			expect.objectContaining({ row: 1, code: 'type-fallback' })
		);
	});

	it('enforces UTF-8 byte and record limits before conversion', async () => {
		await expect(normalize('你'.repeat(Math.ceil(MAX_SOURCE_BYTES / 3)))).rejects.toMatchObject({
			code: 'source-too-large'
		});
		await expect(
			normalize(
				JSON.stringify(
					Array.from({ length: MAX_RECORDS + 1 }, () => ({ type: 'book', title: 'Title' }))
				)
			)
		).rejects.toMatchObject({ code: 'too-many-records' });
	});

	it('rejects remote identifiers instead of making browser metadata requests', async () => {
		await expect(normalize('10.1234/example')).rejects.toMatchObject({
			code: 'unrecognized-format'
		});
		await expect(normalize('https://pubmed.ncbi.nlm.nih.gov/12345/')).rejects.toMatchObject({
			code: 'unrecognized-format'
		});
	});
});
