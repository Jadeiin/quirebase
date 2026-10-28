const MAX_INLINE_MATH_SPAN = 200;
const CURRENCY_AMOUNT_START = /^\d+(?:[.,]\d+)?/;
const EXPLICIT_MATH_SYNTAX = /[\\_^{}=+*/<>]/;

function mathSpanEnd(value: string, openIndex: number): number | null {
	const start = openIndex + 1;
	if (start >= value.length || /\s/.test(value[start])) return null;
	let position = start;
	while (position < value.length) {
		if (value[position] === '\\') {
			position += 2;
			continue;
		}
		if (value[position] === '$') {
			if (
				position - start <= 0 ||
				position - start > MAX_INLINE_MATH_SPAN ||
				/\s/.test(value[position - 1])
			)
				return null;
			const content = value.slice(start, position);
			const amount = content.match(CURRENCY_AMOUNT_START)?.[0] ?? '';
			const remainder = content.slice(amount.length);
			if (
				amount &&
				/[A-Za-z]/.test(remainder) &&
				/\s/.test(remainder) &&
				!EXPLICIT_MATH_SYNTAX.test(content)
			)
				return null;
			return position + 1;
		}
		position += 1;
	}
	return null;
}

// A bounded delimiter grammar shared by display and file projection. This
// identifies candidate spans; each renderer remains responsible for their syntax.
export function mathSegments(value: string): Array<{ value: string; math: boolean }> {
	const segments: Array<{ value: string; math: boolean }> = [];
	let textStart = 0;
	let position = 0;
	while (position < value.length) {
		if (value[position] === '\\') {
			position += 2;
			continue;
		}
		if (value[position] === '$') {
			const end = mathSpanEnd(value, position);
			if (end !== null) {
				if (position > textStart)
					segments.push({ value: value.slice(textStart, position), math: false });
				segments.push({ value: value.slice(position + 1, end - 1), math: true });
				position = textStart = end;
				continue;
			}
		}
		position += 1;
	}
	if (textStart < value.length) segments.push({ value: value.slice(textStart), math: false });
	return segments;
}
