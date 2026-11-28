import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyEdit, BLANK, DEMO, DESIGN, EDITS, resetDemo } from '../scripts/demo-reset';

const SHOWCASE = path.resolve('showcases/todo');
const OVERLAYS = path.resolve('presentation/demo/overlay');

/** One hash over every file of a folder, so any write into it shows. */
async function treeHash(dir: string): Promise<string> {
	const h = createHash('sha256');
	const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
		.filter((e) => e.isFile())
		.map((e) => path.join(e.parentPath, e.name))
		.sort();
	for (const f of files) h.update(path.relative(dir, f)).update(await readFile(f));
	return h.digest('hex');
}

const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));

let root: string;
beforeEach(async () => {
	root = await mkdtemp(path.join(tmpdir(), 'aise-demo-reset-'));
	await cp(SHOWCASE, path.join(root, 'todo'), { recursive: true });
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('resetDemo', () => {
	it('builds the three demo projects and leaves the showcase as it was', async () => {
		const before = await treeHash(path.join(root, 'todo'));
		await resetDemo(root, OVERLAYS);
		expect(await treeHash(path.join(root, 'todo'))).toBe(before);

		const tickets = (await json(path.join(root, DEMO, '.aise/tickets.json'))).tickets;
		expect(tickets.map((t: { id: string; status: string }) => `${t.id} ${t.status}`)).toEqual([
			'TCK-001 done',
			'TCK-002 triaged'
		]);
		const design = await readFile(path.join(root, DESIGN, '.aise/design.json'), 'utf8');
		expect(design).toContain('TaskRepository');
		expect((await json(path.join(root, DESIGN, '.aise/state.json'))).phases.P2.status).toBe(
			'awaiting_approval'
		);
		expect(await readdir(path.join(root, BLANK, '.aise'))).toEqual(['state.json']);
	});

	it('starts over: a second reset removes what the last rehearsal left', async () => {
		await resetDemo(root, OVERLAYS);
		await applyEdit(root, 'bug');
		const first = await treeHash(path.join(root, DEMO));
		await resetDemo(root, OVERLAYS);
		const service = await readFile(path.join(root, DEMO, EDITS.bug.file), 'utf8');
		expect(service).toContain(EDITS.bug.from);
		expect(await treeHash(path.join(root, DEMO))).not.toBe(first);
	});

	it('refuses to build a copy without its overlay', async () => {
		await resetDemo(root, OVERLAYS);
		const empty = await mkdtemp(path.join(tmpdir(), 'aise-no-overlay-'));
		try {
			await expect(resetDemo(root, empty)).rejects.toThrow(/No overlay/);
		} finally {
			await rm(empty, { recursive: true, force: true });
		}
		// Nothing was deleted: the last demo state is still there.
		for (const name of [DEMO, DESIGN, BLANK])
			expect(existsSync(path.join(root, name, '.aise/state.json'))).toBe(true);
	});

	it('never copies the SQLite data of a local run', async () => {
		await cp(path.join(root, 'todo/package.json'), path.join(root, 'todo/data/todo.db'));
		await resetDemo(root, OVERLAYS);
		await expect(readdir(path.join(root, DEMO, 'data'))).rejects.toThrow();
	});
});

// The overlays replace whole files of the showcase. When the showcase changes, they must be
// recorded again (INSTRUCTIONS.md); these fail first.
describe('overlays still match the showcase', () => {
	it('the demo tickets file keeps TCK-001 exactly as committed', async () => {
		const [committed] = (await json(path.join(SHOWCASE, '.aise/tickets.json'))).tickets;
		const [overlay] = (await json(path.join(OVERLAYS, DEMO, '.aise/tickets.json'))).tickets;
		expect(overlay).toEqual(committed);
	});

	it('the design change state keeps every phase it did not touch', async () => {
		const committed = (await json(path.join(SHOWCASE, '.aise/state.json'))).phases;
		const overlay = (await json(path.join(OVERLAYS, DESIGN, '.aise/state.json'))).phases;
		for (const phase of ['P1', 'P5', 'P6', 'P7']) expect(overlay[phase]).toEqual(committed[phase]);
		expect(overlay.P4.designHashes).toEqual(committed.P4.designHashes);
	});
});

describe('applyEdit', () => {
	it.each(['bug', 'drift'] as const)(
		'writes the %s edit once and refuses a second time',
		async (name) => {
			await resetDemo(root, OVERLAYS);
			await applyEdit(root, name);
			const text = await readFile(path.join(root, DEMO, EDITS[name].file), 'utf8');
			expect(text).toContain(EDITS[name].to);
			await expect(applyEdit(root, name)).rejects.toThrow(/does not apply/);
		}
	);
});
