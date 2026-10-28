import { describe, expect, it } from 'vitest';
import { mathSegments } from './inline-math.ts';

describe('shared inline math grammar', () => {
	it('identifies multiple formulas without interpreting their TeX or comparison operators', () => {
		expect(mathSegments(String.raw`Energy $E=mc^2$, $\alpha_i$ and $x<y and z>w$.`)).toEqual([
			{ value: 'Energy ', math: false },
			{ value: 'E=mc^2', math: true },
			{ value: ', ', math: false },
			{ value: String.raw`\alpha_i`, math: true },
			{ value: ' and ', math: false },
			{ value: 'x<y and z>w', math: true },
			{ value: '.', math: false }
		]);
	});

	it.each([
		'Costs $5 and $10; US$5 and CA$10',
		String.raw`An escaped \$x$ delimiter`,
		'$ leading$',
		'$trailing $',
		`$${'x'.repeat(201)}$`
	])('retains currency, escaped, unmatched and oversized delimiters as text: %s', (value) => {
		expect(mathSegments(value)).toEqual([{ value, math: false }]);
	});
});
