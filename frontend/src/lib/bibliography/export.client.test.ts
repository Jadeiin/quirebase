import { afterEach, describe, expect, it, vi } from 'vitest';
import { convertBibliographyExport, type BibliographyExportWorker } from './export.client.ts';
import type { BibliographyExport, ExportEnvelope } from './export-types.ts';

const envelope: ExportEnvelope = { format: 'csl-json', records: [], content: null };
const result: BibliographyExport = {
	text: '[]',
	filename: 'quirebase-export.json',
	mediaType: 'application/json',
	diagnostics: []
};
const fakeWorker = () =>
	({
		postMessage: vi.fn(),
		terminate: vi.fn(),
		onmessage: null,
		onerror: null,
		onmessageerror: null
	}) as BibliographyExportWorker;
afterEach(() => vi.useRealTimers());

describe('bibliography export worker lifecycle', () => {
	it('sends the server envelope/options and terminates exactly once even for late events', async () => {
		const worker = fakeWorker();
		const task = convertBibliographyExport(
			envelope,
			{ format: 'csl-json' },
			{ createWorker: () => worker }
		);
		expect(worker.postMessage).toHaveBeenCalledWith({
			envelope,
			writerOptions: { format: 'csl-json' }
		});
		worker.onmessage?.call(
			worker as Worker,
			new MessageEvent('message', { data: { ok: true, result } })
		);
		worker.onerror?.call(worker as Worker, new ErrorEvent('error'));
		await expect(task).resolves.toEqual(result);
		expect(worker.terminate).toHaveBeenCalledOnce();
	});
	it('preserves structured writer failures and permits cancellation', async () => {
		const failed = fakeWorker();
		const task = convertBibliographyExport(
			envelope,
			{ format: 'csl-json' },
			{ createWorker: () => failed }
		);
		failed.onmessage?.call(
			failed as Worker,
			new MessageEvent('message', {
				data: { ok: false, code: 'invalid-citation-key', message: 'Keys must match.' }
			})
		);
		await expect(task).rejects.toMatchObject({
			code: 'invalid-citation-key',
			message: 'Keys must match.'
		});
		const worker = fakeWorker();
		const signal = new AbortController();
		const cancelled = convertBibliographyExport(
			envelope,
			{ format: 'csl-json' },
			{ createWorker: () => worker, signal: signal.signal }
		);
		signal.abort();
		await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
		expect(worker.terminate).toHaveBeenCalledOnce();
	});
	it('terminates stalled workers and catches message cloning failures', async () => {
		vi.useFakeTimers();
		const worker = fakeWorker();
		const task = convertBibliographyExport(
			envelope,
			{ format: 'csl-json' },
			{ createWorker: () => worker, timeoutMs: 10 }
		);
		const assertion = expect(task).rejects.toMatchObject({ code: 'export-timeout' });
		await vi.advanceTimersByTimeAsync(10);
		await assertion;
		expect(worker.terminate).toHaveBeenCalledOnce();
		const invalid = fakeWorker();
		invalid.postMessage = () => {
			throw new Error('DataCloneError');
		};
		await expect(
			convertBibliographyExport(envelope, { format: 'csl-json' }, { createWorker: () => invalid })
		).rejects.toMatchObject({ code: 'worker-failed' });
		expect(invalid.terminate).toHaveBeenCalledOnce();
	});
});
