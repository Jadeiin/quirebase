import { exportBibliography } from './export.ts';
import {
	BibliographyExportError,
	type ExportWorkerRequest,
	type ExportWorkerResponse
} from './export-types.ts';

self.onmessage = async (event: MessageEvent<ExportWorkerRequest>) => {
	let response: ExportWorkerResponse;
	try {
		response = {
			ok: true,
			result: await exportBibliography(event.data.envelope, event.data.writerOptions)
		};
	} catch (reason) {
		response = {
			ok: false,
			code: reason instanceof BibliographyExportError ? reason.code : 'export-failed',
			message: reason instanceof Error ? reason.message : String(reason)
		};
	}
	self.postMessage(response);
};
