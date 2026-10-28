import { normalizeBibliography } from './normalize.ts';
import {
	BibliographyConversionError,
	type NormalizationInput,
	type WorkerResponse
} from './types.ts';

self.onmessage = async (event: MessageEvent<NormalizationInput>) => {
	let response: WorkerResponse;
	try {
		response = { ok: true, result: await normalizeBibliography(event.data) };
	} catch (reason) {
		response = {
			ok: false,
			code: reason instanceof BibliographyConversionError ? reason.code : 'conversion-failed'
		};
	}
	self.postMessage(response);
};
