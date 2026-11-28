// Resets the live demo (presentation/INSTRUCTIONS.md) to its exact starting point. Run it before
// every rehearsal and before the talk; it costs nothing and needs no API key or Docker.
//   npx tsx scripts/demo-reset.ts                 fresh demo projects
//   npx tsx scripts/demo-reset.ts --apply bug     the injected bug (step 5), if typing it live fails
//   npx tsx scripts/demo-reset.ts --apply drift   the drift edit (step 8), if typing it live fails
// It writes only gitignored scratch projects: `demo-new` (blank, for the P1 step), and `demo` and
// `demo-design`, each a copy of showcases/todo with its prepared overlay from
// presentation/demo/overlay/<project> on top (recorded once from real runs, see INSTRUCTIONS.md).
// The committed showcase is only read. Stop the dev server first: it keeps live runs in memory.
import { existsSync } from 'node:fs';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initialState, writeState } from '../src/lib/server/core/state';
import { ProjectStore } from '../src/lib/server/core/store';

export const DEMO = 'demo';
export const DESIGN = 'demo-design';
export const BLANK = 'demo-new';
/** The copies of the showcase; each gets the overlay folder of the same name. */
const COPIES = [DEMO, DESIGN];
const SOURCE = 'todo';
const SERVICE = 'src/tasks-app/TaskService.ts';

/** The hand edits of steps 5 and 8, the same ones the presenter types in the editor. */
export const EDITS = {
	// Off by one: a task due today counts as overdue, so the REQ-010 AC4 test fails.
	bug: {
		file: SERVICE,
		from: 'task.dueDate !== null && task.dueDate < today;',
		to: 'task.dueDate !== null && task.dueDate <= today;'
	},
	// A public method the design does not have, so the drift check reports it.
	drift: {
		file: SERVICE,
		from: '  /** Adds a new not-done task;',
		to: '  /** Counts the tasks that are not done yet. */\n  async countOpen(): Promise<number> {\n    return (await this.taskStore.findAll()).filter((t) => !t.done).length;\n  }\n\n  /** Adds a new not-done task;'
	}
} as const;

export type EditName = keyof typeof EDITS;

/** Recreates the demo projects under `root`; `overlays` holds one folder per showcase copy. */
export async function resetDemo(root: string, overlays: string): Promise<void> {
	const source = path.join(root, SOURCE);
	if (!existsSync(path.join(source, '.aise/state.json')))
		throw new Error(`No showcase at ${source}`);
	// Checked before anything is deleted, so a missing overlay leaves the last demo state intact.
	// Without it, TCK-002 or the design change would be left out without a word.
	for (const name of COPIES)
		if (!existsSync(path.join(overlays, name)))
			throw new Error(`No overlay at ${path.join(overlays, name)}`);
	for (const name of [...COPIES, BLANK])
		await rm(path.join(root, name), { recursive: true, force: true });
	for (const name of COPIES) {
		const dir = path.join(root, name);
		// data/ holds the SQLite files of a local run of the showcase; the demo starts without them.
		await cp(source, dir, {
			recursive: true,
			filter: (src) => path.relative(source, src).split(path.sep)[0] !== 'data'
		});
		await cp(path.join(overlays, name), dir, { recursive: true });
	}
	// Written directly: an Orchestrator would run recovery over every project under root.
	await writeState(new ProjectStore(path.join(root, BLANK)), initialState());
}

/** Writes one hand edit into the demo copy; throws when it is already in or does not apply. */
export async function applyEdit(root: string, name: EditName): Promise<void> {
	const edit = EDITS[name];
	const file = path.join(root, DEMO, edit.file);
	const text = await readFile(file, 'utf8');
	// The drift edit keeps its anchor, so "already in" is checked on the edited text.
	if (text.includes(edit.to) || !text.includes(edit.from))
		throw new Error(`The ${name} edit does not apply to ${edit.file}; run the reset first`);
	await writeFile(file, text.replace(edit.from, edit.to));
}

async function main() {
	// The dev server reads .env, so AISE_PROJECTS_DIR must come from the same place here.
	if (existsSync('.env')) process.loadEnvFile('.env');
	const root = path.resolve(process.env.AISE_PROJECTS_DIR ?? 'showcases');
	const i = process.argv.indexOf('--apply');
	if (i >= 0) {
		const name = process.argv[i + 1];
		if (name !== 'bug' && name !== 'drift') throw new Error('Usage: --apply bug|drift');
		await applyEdit(root, name);
		console.log(`Applied the ${name} edit to ${path.join(DEMO, EDITS[name].file)}`);
		return;
	}
	await resetDemo(root, fileURLToPath(new URL('../presentation/demo/overlay', import.meta.url)));
	console.log(`Reset ${[...COPIES, BLANK].join(', ')} in ${root}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	main().catch((e: unknown) => {
		console.error(e instanceof Error ? e.message : e);
		process.exit(1);
	});
}
