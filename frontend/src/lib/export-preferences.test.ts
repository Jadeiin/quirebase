// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	bibliographyExportParameters,
	bibliographyWriterOptions,
	defaultExportPreferences,
	exportPreferencesKey,
	readExportPreferences,
	writeExportPreferences
} from './export-preferences';

describe('export preference storage', () => {
	afterEach(() => {
		localStorage.clear();
	});

	it('isolates citation styles by Workspace while sharing other export defaults', () => {
		const preferences = structuredClone(defaultExportPreferences);
		preferences.citation.style = 'workspace-a-custom-style';
		preferences.citation.includeAbstract = false;
		Object.assign(preferences.citation, {
			preserveCase: true,
			encoding: 'latex',
			doiPolicy: 'omit',
			urlPolicy: 'omit_when_doi',
			excludedFields: 'abstract, publisher',
			sortBy: 'author'
		});
		preferences.document.includeAnnotations = true;
		writeExportPreferences('reader', preferences, 'workspace-a');

		expect(readExportPreferences('reader', 'workspace-a')).toEqual(preferences);
		expect(readExportPreferences('reader', 'workspace-b')).toEqual({
			...preferences,
			citation: { ...preferences.citation, style: 'apa' }
		});
		expect(readExportPreferences('reader').citation.style).toBe('apa');
		expect(readExportPreferences('other-reader', 'workspace-a')).toEqual(defaultExportPreferences);

		const otherPreferences = readExportPreferences('reader', 'workspace-b');
		otherPreferences.citation.style = 'workspace-b-custom-style';
		writeExportPreferences('reader', otherPreferences, 'workspace-b');
		expect(readExportPreferences('reader', 'workspace-a').citation.style).toBe(
			'workspace-a-custom-style'
		);
		expect(readExportPreferences('reader', 'workspace-b').citation.style).toBe(
			'workspace-b-custom-style'
		);
	});

	it('falls back to defaults when stored JSON is malformed', () => {
		localStorage.setItem(exportPreferencesKey('reader'), '{stale');

		expect(readExportPreferences('reader')).toEqual(defaultExportPreferences);
	});

	it.each(['published', 'publication'] as const)(
		'persists %s sorting in the current preference schema and sends descending export parameters',
		(sortBy) => {
			const preferences = structuredClone(defaultExportPreferences);
			preferences.citation.sortBy = sortBy;
			preferences.citation.sortDirection = 'desc';
			writeExportPreferences('reader', preferences, 'workspace-a');
			expect(exportPreferencesKey('reader')).toBe('quirebase:export-preferences:v1:account:reader');
			expect(JSON.parse(localStorage.getItem(exportPreferencesKey('reader'))!)).toMatchObject({
				schemaVersion: 1,
				citation: { sortBy, sortDirection: 'desc' }
			});
			const stored = readExportPreferences('reader', 'workspace-a');
			expect(stored.citation).toMatchObject({ sortBy, sortDirection: 'desc' });
			expect(readExportPreferences('reader', 'workspace-b').citation).toMatchObject({
				sortBy,
				sortDirection: 'desc'
			});
			for (const format of ['bibtex', 'biblatex', 'ris', 'csl-json', 'commonmeta']) {
				expect(bibliographyExportParameters(stored.citation, format)).toMatchObject({
					sort_by: sortBy,
					sort_direction: 'desc'
				});
			}
		}
	);

	it('does not interpret the removed year sort value as a current sorting option', () => {
		localStorage.setItem(
			exportPreferencesKey('reader'),
			JSON.stringify({ schemaVersion: 1, citation: { sortBy: 'year' }, document: {} })
		);
		expect(readExportPreferences('reader').citation.sortBy).toBe('input');
	});

	it('falls back to defaults when localStorage cannot be read', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new DOMException('blocked', 'SecurityError');
		});

		expect(readExportPreferences('reader')).toEqual(defaultExportPreferences);
	});

	it('falls back to defaults for invalid preference field types', () => {
		localStorage.setItem(
			exportPreferencesKey('reader'),
			JSON.stringify({
				schemaVersion: 1,
				citation: {
					format: 'invalid',
					includeAbstract: 'yes',
					preserveCase: 'yes',
					encoding: 'invalid',
					doiPolicy: 'invalid',
					urlPolicy: 'invalid',
					excludedFields: [],
					sortBy: 'invalid'
				},
				document: { includeAnnotations: 'yes' }
			})
		);

		expect(readExportPreferences('reader')).toEqual(defaultExportPreferences);
	});

	it('keeps canonical content options separate from local file formatting', () => {
		const citation = {
			...defaultExportPreferences.citation,
			preserveCase: true,
			encoding: 'latex' as const,
			doiPolicy: 'omit' as const,
			urlPolicy: 'omit_when_doi' as const,
			excludedFields: 'abstract, publisher\nURL',
			bibtexExcludedFields: 'note, keywords',
			sortBy: 'author' as const,
			sortDirection: 'desc' as const,
			includeAbstract: false,
			prettyPrint: false,
			lineEnding: 'crlf' as const
		};
		for (const format of ['bibtex', 'biblatex', 'ris', 'endnote', 'csl-json']) {
			expect(bibliographyExportParameters(citation, format)).toMatchObject({
				file_format: 'csl-json',
				doi_policy: 'omit',
				url_policy: 'omit_when_doi',
				excluded_fields: ['abstract', 'publisher', 'URL'],
				sort_by: 'author',
				sort_direction: 'desc',
				include_abstract: false
			});
			expect(bibliographyExportParameters(citation, format)).not.toHaveProperty('encoding');
			expect(bibliographyExportParameters(citation, format)).not.toHaveProperty('preserve_case');
		}
		expect(bibliographyWriterOptions(citation, 'biblatex')).toMatchObject({
			format: 'biblatex',
			encoding: 'latex',
			preserveCase: true,
			bibtexExcludedFields: ['note', 'keywords'],
			lineEnding: 'crlf'
		});
		expect(bibliographyWriterOptions(citation, 'ris')).toEqual({
			format: 'ris',
			lineEnding: 'crlf'
		});
		expect(bibliographyWriterOptions(citation, 'csl-json')).toEqual({
			format: 'csl-json',
			prettyPrint: false,
			lineEnding: 'crlf'
		});
		expect(bibliographyExportParameters(citation, 'csl')).toMatchObject({
			file_format: 'csl',
			sort_by: 'input',
			sort_direction: 'asc'
		});
		expect(bibliographyExportParameters(citation, 'commonmeta')).toMatchObject({
			file_format: 'commonmeta',
			include_abstract: true,
			excluded_fields: [],
			doi_policy: 'include',
			url_policy: 'include'
		});
	});

	it('keeps export controls usable when localStorage cannot be written', () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});

		expect(() =>
			writeExportPreferences('reader', structuredClone(defaultExportPreferences))
		).not.toThrow();
	});
});
