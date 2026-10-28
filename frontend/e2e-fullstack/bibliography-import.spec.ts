import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('bibliography Workers preserve imports, names and Citation Keys and export native formats', async ({
	page
}) => {
	await page.addInitScript(() =>
		Object.defineProperty(window, 'showSaveFilePicker', { value: undefined })
	);
	await page.goto('/');
	await page.getByLabel('Username').fill('admin');
	await page.getByLabel('Password').fill('quirebase-e2e');
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
	const workspaceId = new URL(page.url()).pathname.split('/').at(-1)!;
	const base = `/api/v1/workspaces/${workspaceId}`;
	await page.goto(`/workspace/${workspaceId}/import`);
	await page.getByRole('tab', { name: 'Bibliography', exact: true }).click();
	await page.getByRole('textbox', { name: 'Or paste bibliography data' }).fill(String.raw`
@string{bad = }
@article{WorkerStable2024,
  title = {Worker bibliography integration},
  author = {{Acme, Research and Development} and von Last, Jr, First},
  editor = {Editor, Ada},
  year = {2024},
  doi = {10.1234/worker_integration},
  url = {https://example.org/a%2Fb?first=one_two&second=two},
  abstract = {Use \textless{}i\textgreater{} in HTML and \textit{real emphasis}}
}
@article{broken,title= }
@article{WorkerLast2025,title={Worker bibliography valid sibling},year={2025}}
`);
	const stagingResponse = page.waitForResponse(
		(response) =>
			response.url().endsWith(`${base}/imports/bibliography`) && response.status() === 201
	);
	await page.getByRole('button', { name: 'Preview bibliography' }).click();
	const staged = await (await stagingResponse).json();
	expect(staged.records).toHaveLength(2);
	expect(staged.records.map((record: { citation_key: string }) => record.citation_key)).toEqual([
		'WorkerStable2024',
		'WorkerLast2025'
	]);
	expect(staged.errors).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ row: null, severity: 'error', code: 'parse-error' }),
			expect.objectContaining({ row: 2, severity: 'error' })
		])
	);
	expect(staged.records[0].metadata.url).toBe('https://example.org/a%2Fb?first=one_two&second=two');
	expect(staged.records[0].metadata.description).toBe(
		'Use &lt;i&gt; in HTML and <i>real emphasis</i>'
	);
	const credits = staged.records[0].metadata.contributors;
	expect(credits[0]).toMatchObject({
		type: 'Organization',
		organization: { name: 'Acme, Research and Development' },
		roles: ['Author']
	});
	expect(credits[1].person.family_name).toContain('Last');
	expect(credits[1].person.name).toContain('von');
	expect(credits[1].person.name).toContain('Jr');
	await expect(page.getByText('Worker bibliography integration', { exact: true })).toBeVisible();
	await expect(page.getByText('WorkerStable2024', { exact: true })).toBeVisible();
	await expect(page.getByText('Row 3', { exact: true })).toBeVisible();
	await page.reload();
	await expect(page.getByText('Worker bibliography valid sibling', { exact: true })).toBeVisible();
	await expect(page.getByText('WorkerLast2025', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Commit', exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`/workspace/${workspaceId}/library$`));
	const items = await (
		await page.request.get(`${base}/items?query=Worker+bibliography&limit=10`)
	).json();
	expect(items.total).toBe(2);
	const detail = await (await page.request.get(`${base}/items/${items.items[0].id}`)).json();
	expect(detail.citation_key).toMatch(/^Worker(Stable2024|Last2025)$/);
	const replay = await page.request.post(`${base}/imports/${staged.id}/commit`, {
		headers: { Origin: new URL(page.url()).origin }
	});
	expect(replay.ok()).toBe(true);
	expect(
		(await (await page.request.get(`${base}/items?query=Worker+bibliography`)).json()).total
	).toBe(2);
	const original = items.items.find(
		(item: { title_html: string }) => item.title_html === 'Worker bibliography integration'
	);
	await page.goto(`/workspace/${workspaceId}/item/${original.id}`);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	for (const format of ['biblatex', 'endnote']) {
		await page.getByRole('combobox', { name: 'Format', exact: true }).selectOption(format);
		const downloaded = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Download file', exact: true }).click();
		const file = await downloaded;
		const output = await readFile((await file.path())!, 'utf8');
		expect(output).toContain('Worker bibliography integration');
		expect(output).toContain('Editor');
		expect(output).toContain('Acme');
		if (format === 'biblatex') {
			expect(output).toContain('{WorkerStable2024,');
			expect(output).toContain('von');
			expect(output).toContain('Jr');
			expect(output).toContain('10.1234/worker_integration');
			expect(output).toContain('https://example.org/a%2Fb?first=one_two&second=two');
			expect(output).toContain('\\textless{}i\\textgreater{}');
			expect(output).toContain('\\textit{real emphasis}');
		}
	}
	const softwareResponse = await page.request.post(`${base}/items`, {
		headers: { Origin: new URL(page.url()).origin },
		data: {
			citation_key: 'WorkerSoftware2026',
			metadata: {
				id: 'urn:quirebase:worker-software',
				type: 'Software',
				title: 'Worker versioned software',
				version: '2.1.0',
				contributors: [
					{ type: 'Organization', organization: { name: 'Research Team' }, roles: ['Author'] }
				]
			}
		}
	});
	expect(softwareResponse.status()).toBe(201);
	const software = await softwareResponse.json();
	await page.goto(`/workspace/${workspaceId}/item/${software.id}`);
	await page.getByRole('button', { name: 'Export', exact: true }).click();
	await page.getByRole('combobox', { name: 'Format', exact: true }).selectOption('cff');
	const cffDownloaded = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Download file', exact: true }).click();
	const cff = await readFile((await (await cffDownloaded).path())!, 'utf8');
	expect(cff).toContain('type: software');
	expect(cff).toContain('version: 2.1.0');
	expect(cff).toContain('Worker versioned software');
	await expect(page.getByText('Export diagnostics', { exact: true })).toBeVisible();
});
