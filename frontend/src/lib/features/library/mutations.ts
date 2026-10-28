import { mutationOptions, type QueryClient } from '@tanstack/svelte-query';
import { ApiError, createWorkspaceApi } from '#lib/api/client.js';
import { invalidateLibrary, invalidateProject, invalidateTags } from '#lib/query/invalidation.js';
import { downloadBibliographyExport } from '#lib/bibliography/download.js';
import type { ExportDiagnostic } from '#lib/bibliography/export-types.js';
import type { ExportPreferences } from '#lib/export-preferences.js';
import { workspaceKeys } from '#lib/workspaces/keys.js';

export type LibraryBulkAction = 'add_project' | 'add_tag' | 'bibliography' | 'documents' | 'delete';

export type LibraryBulkInput = {
	action: LibraryBulkAction;
	itemIds: string[];
	projectId: string;
	tagName: string;
	exportFormat: string;
	preferences: ExportPreferences;
};

function archiveFilename(includeAnnotations: boolean, includeSupplements: boolean): string {
	const kind =
		includeAnnotations && includeSupplements
			? 'annotated-bundle'
			: includeAnnotations
				? 'annotated-pdfs'
				: includeSupplements
					? 'bundle'
					: 'pdfs';
	return `quirebase-selected-${kind}.zip`;
}

export async function runLibraryBulkDownload(
	workspaceId: string,
	input: LibraryBulkInput
): Promise<ExportDiagnostic[]> {
	const api = createWorkspaceApi(workspaceId);
	if (input.action === 'bibliography') {
		const result = await downloadBibliographyExport(
			api,
			{ itemIds: input.itemIds },
			input.preferences.citation,
			input.exportFormat
		);
		return result.diagnostics;
	}
	await api.download(
		'/workspaces/{workspace_id}/items/documents/archive',
		{
			body: {
				item_ids: input.itemIds,
				include_annotations: input.preferences.document.includeAnnotations,
				include_supplements: input.preferences.document.includeSupplements,
				timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
			}
		},
		{
			suggestedName: archiveFilename(
				input.preferences.document.includeAnnotations,
				input.preferences.document.includeSupplements
			)
		}
	);
	return [];
}

export async function runLibraryBulkMutation(
	workspaceId: string,
	input: LibraryBulkInput,
	queryClient: QueryClient
): Promise<void> {
	const api = createWorkspaceApi(workspaceId);
	await api.request('POST', '/workspaces/{workspace_id}/items/bulk', {
		body: {
			item_ids: input.itemIds,
			action: input.action,
			project_id: input.projectId || undefined,
			tag_name: input.tagName,
			confirmation: input.action === 'delete' ? 'delete' : ''
		}
	});
	const invalidations = [invalidateLibrary(queryClient, workspaceId)];
	if (input.action === 'add_project' && input.projectId) {
		invalidations.push(invalidateProject(queryClient, workspaceId));
	}
	if (input.action === 'delete') {
		// Deleting Items also removes them from their Projects.
		invalidations.push(invalidateProject(queryClient, workspaceId));
	}
	if (input.action === 'add_tag') {
		invalidations.push(invalidateTags(queryClient, workspaceId));
	}
	await Promise.all(invalidations);
}

export type LibraryBulkMutation = {
	input: LibraryBulkInput;
	afterMutation?: () => void;
};

export function libraryBulkMutationOptions(workspaceId: string, queryClient: QueryClient) {
	return mutationOptions({
		mutationKey: workspaceKeys.mutation(workspaceId, 'library-bulk'),
		mutationFn: async ({ input }: LibraryBulkMutation) => {
			if (input.action === 'bibliography' || input.action === 'documents') {
				return runLibraryBulkDownload(workspaceId, input);
			}
			await runLibraryBulkMutation(workspaceId, input, queryClient);
			return [];
		},
		onSuccess: async (_result, mutation) => {
			mutation.afterMutation?.();
		},
		onError: async (reason, { input }) => {
			if (
				input.action === 'add_project' &&
				reason instanceof ApiError &&
				reason.code === 'project_lifecycle_error'
			) {
				await invalidateProject(queryClient, workspaceId);
			}
		}
	});
}
