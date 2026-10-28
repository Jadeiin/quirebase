import { afterEach, describe, expect, it, vi } from 'vitest';
import { convertBibliography, type BibliographyWorker } from './client.ts';
import type { NormalizedBibliography } from './types.ts';

function fakeWorker() {
	return {
		postMessage: vi.fn(),
		terminate: vi.fn(),
		onmessage: null,
		onerror: null,
		onmessageerror: null
	} as BibliographyWorker;
}
const result: NormalizedBibliography = {
	format: 'csl-json',
	records: [],
	diagnostics: [],
	source: { format: 'bibtex', converter: 'Citation.js', version: '0.9.0', filename: null }
};
afterEach(() => vi.useRealTimers());

describe('bibliography worker lifecycle', () => {
	it('sends source data to a worker and terminates it after completion', async () => {
		const worker = fakeWorker();
		const input = { text: '@article{key,title={Title}}', format: 'auto' };
		const task = convertBibliography(input, { createWorker: () => worker });
		expect(worker.postMessage).toHaveBeenCalledWith(input);
		worker.onmessage?.call(
			worker as Worker,
			new MessageEvent('message', { data: { ok: true, result } })
		);
		await expect(task).resolves.toEqual(result);
		expect(worker.terminate).toHaveBeenCalledOnce();
	});

	it('terminates conversion when navigation aborts its signal', async () => {
		const worker = fakeWorker();
		const controller = new AbortController();
		const task = convertBibliography(
			{ text: 'input' },
			{ signal: controller.signal, createWorker: () => worker }
		);
		controller.abort();
		await expect(task).rejects.toMatchObject({ name: 'AbortError' });
		expect(worker.terminate).toHaveBeenCalledOnce();
	});

	it('terminates stalled workers and permits a fresh attempt', async () => {
		vi.useFakeTimers();
		const failed = fakeWorker();
		const task = convertBibliography(
			{ text: 'input' },
			{ timeoutMs: 10, createWorker: () => failed }
		);
		const assertion = expect(task).rejects.toMatchObject({ code: 'conversion-timeout' });
		await vi.advanceTimersByTimeAsync(10);
		await assertion;
		expect(failed.terminate).toHaveBeenCalledOnce();
		const retried = fakeWorker();
		const retry = convertBibliography({ text: 'input' }, { createWorker: () => retried });
		retried.onmessage?.call(
			retried as Worker,
			new MessageEvent('message', { data: { ok: true, result } })
		);
		await expect(retry).resolves.toEqual(result);
		expect(retried.terminate).toHaveBeenCalledOnce();
	});

	it('reports worker loading failures without leaving the caller pending', async () => {
		const worker = fakeWorker();
		const task = convertBibliography({ text: 'input' }, { createWorker: () => worker });
		worker.onerror?.call(worker as Worker, new ErrorEvent('error'));
		await expect(task).rejects.toMatchObject({ code: 'worker-failed' });
		expect(worker.terminate).toHaveBeenCalledOnce();
	});
});
