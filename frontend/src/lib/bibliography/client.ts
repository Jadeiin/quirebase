import {
	BibliographyConversionError,
	MAX_SOURCE_BYTES,
	type NormalizationInput,
	type NormalizedBibliography,
	type WorkerResponse
} from './types.ts';

export type BibliographyWorker = Pick<
	Worker,
	'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'
>;

export function convertBibliography(
	input: NormalizationInput,
	options: {
		signal?: AbortSignal;
		timeoutMs?: number;
		createWorker?: () => BibliographyWorker;
	} = {}
): Promise<NormalizedBibliography> {
	if (new TextEncoder().encode(input.text).byteLength > MAX_SOURCE_BYTES)
		return Promise.reject(new BibliographyConversionError('source-too-large'));
	if (options.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
	return new Promise((resolve, reject) => {
		let worker: BibliographyWorker;
		try {
			worker =
				options.createWorker?.() ??
				new Worker(new URL('./normalize.worker.ts', import.meta.url), { type: 'module' });
		} catch {
			reject(new BibliographyConversionError('worker-failed'));
			return;
		}
		const settle = (complete: () => void) => {
			clearTimeout(timeout);
			options.signal?.removeEventListener('abort', abort);
			worker.terminate();
			complete();
		};
		const abort = () => settle(() => reject(new DOMException('Aborted', 'AbortError')));
		const timeout = setTimeout(
			() => settle(() => reject(new BibliographyConversionError('conversion-timeout'))),
			options.timeoutMs ?? 30_000
		);
		options.signal?.addEventListener('abort', abort, { once: true });
		worker.onmessage = (event: MessageEvent<WorkerResponse>) =>
			settle(() => {
				if (event.data.ok) resolve(event.data.result);
				else reject(new BibliographyConversionError(event.data.code));
			});
		worker.onerror = worker.onmessageerror = () =>
			settle(() => reject(new BibliographyConversionError('worker-failed')));
		try {
			worker.postMessage(input);
		} catch {
			settle(() => reject(new BibliographyConversionError('worker-failed')));
		}
	});
}
