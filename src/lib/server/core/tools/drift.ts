import { z } from 'zod';
import { planPaths } from '../../codegen/plan';
import { PAGE } from '../client';
import { readdir } from 'node:fs/promises';
import { detectDrift, pageDrift, type DriftItem } from '../drift';
import { pageRouteDrift, type ProjectText } from '../page-routes';
import type { ProjectStore } from '../store';
import { DesignDoc } from '../schemas/design';
import { buildCodeModel } from './code-model';
import { DESIGN_PATH } from './design';
import { defineTool, ToolError } from './registry';

/** The `.ts`, `.html` and `.js` files under src/ and public/ with their text, for the page route check. */
export async function pageFiles(store: ProjectStore): Promise<ProjectText[]> {
	const out: ProjectText[] = [];
	for (const root of ['src', 'public']) {
		const names = await readdir(store.resolve(root), { recursive: true }).catch(() => []);
		for (const name of names) {
			const rel = `${root}/${name.split('\\').join('/')}`;
			if (!/\.(ts|html|js)$/.test(rel) || rel.includes('node_modules')) continue;
			const text = await store.readText(rel).catch(() => null);
			if (text !== null) out.push({ path: rel, text });
		}
	}
	return out;
}

/**
 * Design against the code under src/, private members included, the client components against
 * the `@trace` comment of the browser page, and the paths the page calls against the routes in
 * src/app/ (#64). Shared with the P4 checks.
 */
export async function checkDrift(store: ProjectStore): Promise<DriftItem[]> {
	const design = await store.readJson(DESIGN_PATH, DesignDoc);
	if (!design) throw new ToolError('There is no design yet, so there is nothing to compare with.');
	const code = buildCodeModel(store.dir, { includePrivate: true });
	let paths: Record<string, string>;
	try {
		paths = planPaths(design);
	} catch (e) {
		throw new ToolError((e as Error).message);
	}
	return [
		...detectDrift(design, code, paths),
		...pageDrift(design, await store.readText(PAGE)),
		...pageRouteDrift(await pageFiles(store))
	];
}

export const detectDriftTool = defineTool({
	name: 'detect_drift',
	description:
		'Compare the design with the code under src/ (outside src/app/). Reports classes missing in code, exported classes missing in the design, and changed names, files, REQ IDs, attributes, methods, enum values, inheritance, dependencies on injectable classes the code does not use or the constructor does not take, constructor parameters of a design class type with no relation in the design, a @trace comment in public/index.html whose IDs differ from the client components, and a path the scripts of the page call that no route in src/app/ registers. Takes no input.',
	input: z.strictObject({}),
	async run({ store }) {
		const items = await checkDrift(store);
		return { clean: items.length === 0, items };
	}
});
