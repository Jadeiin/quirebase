import { plugins } from '@citation-js/core';

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): value is ObjectValue =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** Convert native entries after loading plugin-bibtex, retaining its mappings and crossrefs. */
export function bibtexEntriesToCsl(
	entries: readonly unknown[]
): ReturnType<typeof plugins.input.chain> {
	const { fieldTypes, commands } = plugins.config.get('@bibtex').constants as {
		fieldTypes: Record<string, readonly string[]>;
		commands: Record<string, string | null>;
	};
	// UPSTREAM (plugin-bibtex 0.9.0): value parsing re-encodes URIs and emits
	// literal <>& as CSL markup. Protect their spelling through native conversion.
	const source = JSON.stringify(entries);
	let prefix = 'qbxbibreadx';
	while (source.includes(prefix)) prefix += 'x';
	const replacements = new Map<string, { rich: string; literal: string }>();
	const markers = new Map<string, string>();
	const protect = (rich: string, literal = rich): string => {
		const key = JSON.stringify([rich, literal]);
		const previous = markers.get(key);
		if (previous) return previous;
		const marker = `${prefix}${replacements.size}xq`;
		replacements.set(marker, { rich, literal });
		markers.set(key, marker);
		return marker;
	};
	const entities: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;' };
	const protectLiteral = (text: string): string =>
		// Match native command tokens as a whole so an escaped backslash never
		// turns the following command name into a literal-character command.
		text.replace(/\\(?:[a-zA-Z]+|.) *|[<>&]/g, (token) => {
			const command = token.slice(1).trim();
			const literal = token.startsWith('\\')
				? (commands[command] ?? (command === '&' ? '&' : undefined))
				: token;
			if (!literal || !entities[literal]) return token;
			// Native symbolic escapes retain trailing spaces; named commands do not.
			const trailing = token.startsWith('\\&') ? token.slice(2) : '';
			return protect(entities[literal], literal) + trailing;
		});
	const protectedEntries = entries.map((entry) => {
		if (!object(entry) || !object(entry.properties)) return entry;
		const properties = Object.fromEntries(
			Object.entries(entry.properties).map(([field, value]) => {
				if (typeof value !== 'string' || !value) return [field, value];
				const type = fieldTypes[field]?.[1];
				// Protection precedes native value parsing, so inherited crossref
				// values receive the same treatment without reimplementing inheritance.
				return [
					field,
					type === 'uri'
						? protect(value)
						: type === 'title' || type === 'literal'
							? protectLiteral(value)
							: value
				];
			})
		);
		return { ...entry, properties };
	});
	const pattern = new RegExp(`${prefix}\\d+xq`, 'g');
	const restore = <T>(value: T, literal = false): T => {
		if (typeof value === 'string')
			return value.replace(
				pattern,
				(marker) => replacements.get(marker)?.[literal ? 'literal' : 'rich'] ?? marker
			) as T;
		if (Array.isArray(value)) return value.map((child) => restore(child, literal)) as T;
		if (object(value))
			return Object.fromEntries(
				// Native mapping can promote literal fields such as howpublished
				// into identifiers. Restore according to the resulting CSL field.
				Object.entries(value).map(([key, child]) => [
					key,
					restore(child, key === 'DOI' || key === 'URL')
				])
			) as T;
		return value;
	};
	return restore(
		plugins.input.chain(protectedEntries, {
			generateGraph: false,
			strict: true,
			maxChainLength: 10,
			target: '@csl/list+object',
			forceType: '@biblatex/entries+list'
		})
	);
}
