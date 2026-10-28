import {
	BibliographyExportError,
	MAX_EXPORT_BYTES,
	MAX_EXPORT_RECORDS,
	type BibliographyExport,
	type ExportEnvelope,
	type ExportWorkerResponse,
	type ExportWriterOptions
} from './export-types.ts';

export type BibliographyExportWorker = Pick<
	Worker,
	'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'
>;

export function convertBibliographyExport(
	envelope: ExportEnvelope,
	writerOptions: ExportWriterOptions,
	options: {
		signal?: AbortSignal;
		timeoutMs?: number;
		createWorker?: () => BibliographyExportWorker;
	} = {}
): Promise<BibliographyExport> {
	if (options.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
	try {
		if (
			!Array.isArray(envelope.records) ||
			envelope.records.length > MAX_EXPORT_RECORDS ||
			new TextEncoder().encode(JSON.stringify(envelope)).byteLength > MAX_EXPORT_BYTES
		)
			return Promise.reject(new BibliographyExportError('export-too-large'));
	} catch {
		return Promise.reject(new BibliographyExportError('invalid-envelope'));
	}
	return new Promise((resolve, reject) => {
		let worker: BibliographyExportWorker;
		try {
			worker =
				options.createWorker?.() ??
				new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
		} catch {
			reject(new BibliographyExportError('worker-failed'));
			return;
		}
		let settled = false;
		const settle = (complete: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			options.signal?.removeEventListener('abort', abort);
			worker.terminate();
			complete();
		};
		const abort = () => settle(() => reject(new DOMException('Aborted', 'AbortError')));
		const timeout = setTimeout(
			() => settle(() => reject(new BibliographyExportError('export-timeout'))),
			options.timeoutMs ?? 60_000
		);
		options.signal?.addEventListener('abort', abort, { once: true });
		worker.onmessage = (event: MessageEvent<ExportWorkerResponse>) =>
			settle(() => {
				if (event.data.ok) resolve(event.data.result);
				else reject(new BibliographyExportError(event.data.code, event.data.message));
			});
		worker.onerror = worker.onmessageerror = () =>
			settle(() => reject(new BibliographyExportError('worker-failed')));
		try {
			worker.postMessage({ envelope, writerOptions });
		} catch {
			settle(() => reject(new BibliographyExportError('worker-failed')));
		}
	});
}
