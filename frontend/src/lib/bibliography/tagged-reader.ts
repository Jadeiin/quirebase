const richTextFields = new Set([
	'title',
	'title-short',
	'shortTitle',
	'container-title',
	'container-title-short',
	'collection-title',
	'original-title',
	'reviewed-title',
	'event-title',
	'volume-title',
	'volume-title-short',
	'part-title',
	'abstract',
	'annote',
	'note'
]);

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const escape = (text: string): string => text.replace(/[&<>]/g, (character) => entities[character]);

/** Make tagged-format plaintext safe for CSL rich-text fields without changing other values. */
export function plainCslText<T extends object>(records: readonly T[]): T[] {
	return records.map(
		(record) =>
			Object.fromEntries(
				Object.entries(record).map(([field, value]) => [
					field,
					richTextFields.has(field) && typeof value === 'string' ? escape(value) : value
				])
			) as T
	);
}
import { plugins } from '@citation-js/core';

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): value is ObjectValue =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function strings(value: unknown, convert: (text: string) => string): unknown {
	if (typeof value === 'string') return convert(value);
	if (Array.isArray(value)) return value.map((child) => strings(child, convert));
	if (object(value))
		return Object.fromEntries(
			Object.entries(value).map(([key, child]) => [key, strings(child, convert)])
		);
	return value;
}

/** Preserve native RefWorks tokens while keeping literal HTML and non-rich values distinct. */
export function refworksToCsl(value: unknown): ReturnType<typeof plugins.input.chain> {
	const prepared =
		object(value) && object(value.fields)
			? { ...value, fields: strings(value.fields, escape) }
			: value;
	const records = plugins.input.chain(prepared, {
		generateGraph: false,
		strict: true,
		maxChainLength: 10,
		target: '@csl/list+object',
		forceType: '@refworks/record'
	});
	const original: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };
	const restore = (text: string): string =>
		text.replace(/&(amp|lt|gt);/g, (entity) => original[entity]);
	return records.map(
		(record) =>
			Object.fromEntries(
				Object.entries(record).map(([field, child]) => [
					field,
					richTextFields.has(field) ? child : strings(child, restore)
				])
			) as (typeof records)[number]
	);
}
