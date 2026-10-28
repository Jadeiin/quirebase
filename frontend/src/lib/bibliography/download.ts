import { downloadGeneratedFile, type createWorkspaceApi } from '#lib/api/client.js';
import {
	bibliographyExportParameters,
	bibliographyFilename,
	bibliographyWriterOptions,
	type ExportPreferences
} from '#lib/export-preferences.js';
import type { BibliographyExport } from './export-types.js';

type WorkspaceApi = ReturnType<typeof createWorkspaceApi>;
type ExportSelection = { itemId: string } | { itemIds: string[] };

export async function prepareBibliographyExport(
	api: WorkspaceApi,
	selection: ExportSelection,
	citation: ExportPreferences['citation'],
	format: string
): Promise<BibliographyExport> {
	const parameters = bibliographyExportParameters(citation, format);
	const envelope =
		'itemId' in selection
			? await api.request('GET', '/workspaces/{workspace_id}/items/{item_id}/bibliography', {
					params: { path: { item_id: selection.itemId }, query: parameters }
				})
			: await api.request('POST', '/workspaces/{workspace_id}/items/bibliography', {
					body: { ...parameters, item_ids: selection.itemIds }
				});
	const { convertBibliographyExport } = await import('./export.client.js');
	return convertBibliographyExport(envelope, bibliographyWriterOptions(citation, format));
}

export async function downloadBibliographyExport(
	api: WorkspaceApi,
	selection: ExportSelection,
	citation: ExportPreferences['citation'],
	format: string
): Promise<BibliographyExport> {
	let result: BibliographyExport | undefined;
	await downloadGeneratedFile(bibliographyFilename(format), async () => {
		result = await prepareBibliographyExport(api, selection, citation, format);
		return new Blob([result.text], { type: `${result.mediaType};charset=utf-8` });
	});
	return result!;
}
