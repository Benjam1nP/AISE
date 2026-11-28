import type { DriftItem } from './drift';

/*
 * Page calls against routes (#64). Plain text scanning, no LLM and no container: the paths the
 * page's scripts call must match a route registered in src/app/. In the to do showcase the first
 * page fetched /tasks while the API was /api/tasks, and typecheck, drift and GET /health were green.
 * A false positive would block the P4 gate, so the scan only counts what is clearly a call: a path
 * passed to fetch or to a function the page defines, and it says nothing when the routes use a
 * form it does not read (a router, an array of paths).
 */

export type ProjectText = { path: string; text: string };
export type Route = { method: string; path: string };
/** `method` is null when the page passes it in a variable. */
export type PageCall = { path: string; line: number; method: string | null };

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const ROUTE = /\bapp\.(get|post|put|patch|delete)\(\s*(['"`])(\/[^'"`]*)\2/g;
/** Route forms this scan does not read; with one of them it reports nothing. */
const UNREAD = new RegExp(
	[
		/\bRouter\s*\(/, // also in a file outside src/app/ that app.use mounts
		/\bapp\.(?:route|all)\(/,
		/\bapp\.(?:get|post|put|patch|delete)\(\s*[^'"`\s)]/, // a path that is not a literal, or a list
		/\bapp\.use\(\s*\[/,
		/\bapp\.use\(\s*(['"`])\/[^'"`]*\1\s*,\s*(?!express\.static)/ // a router mounted under a path
	]
		.map((r) => r.source)
		.join('|')
);
const SCRIPT = /<script\b[^>]*>([\s\S]*?)<\/script>/g;
const QUOTES = `'"\``;

/** The routes registered with app.get, app.post, ... and a literal path, in file order. */
export function routesIn(text: string): Route[] {
	return [...text.matchAll(ROUTE)].map((m) => ({ method: m[1].toUpperCase(), path: m[3] }));
}

/** The string literal opening at `i`: its text (a template's `${...}` as `${x}`) and the index after it. */
function literalAt(s: string, i: number): { text: string; end: number } {
	const q = s[i];
	let text = '';
	let j = i + 1;
	while (j < s.length && s[j] !== q) {
		if (s[j] === '\\') {
			text += s[j + 1] ?? '';
			j += 2;
		} else if (q === '`' && s[j] === '$' && s[j + 1] === '{') {
			j = blockEnd(s, j + 1);
			text += '${x}';
		} else text += s[j++];
	}
	return { text, end: j + 1 };
}

/** The index after the bracket that closes the one at `i`, skipping strings inside. */
function blockEnd(s: string, i: number): number {
	let depth = 0;
	while (i < s.length) {
		const c = s[i];
		if (QUOTES.includes(c)) {
			i = literalAt(s, i).end;
			continue;
		}
		if ('([{'.includes(c)) depth++;
		else if (')]}'.includes(c) && --depth === 0) return i + 1;
		i++;
	}
	return i;
}

/** The end of the expression operand at `i`: up to `+ , ; )` or a newline at depth 0. */
function operandEnd(s: string, i: number): number {
	while (i < s.length) {
		const c = s[i];
		if (QUOTES.includes(c)) i = literalAt(s, i).end;
		else if ('([{'.includes(c)) i = blockEnd(s, i);
		else if (')]}+,;\n'.includes(c)) return i;
		else i++;
	}
	return i;
}

const skipSpace = (s: string, i: number) => {
	while (/\s/.test(s[i] ?? '')) i++;
	return i;
};
const prevChar = (s: string, i: number) => {
	let j = i - 1;
	while (j >= 0 && /\s/.test(s[j])) j--;
	return { c: s[j] ?? '', at: j };
};

/** The script with comments and regex literals blanked, keeping offsets and line breaks. */
function stripComments(s: string): string {
	const out = s.split('');
	const blank = (from: number, to: number) => {
		for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
	};
	let i = 0;
	while (i < s.length) {
		const c = s[i];
		if (QUOTES.includes(c)) i = literalAt(s, i).end;
		else if (c === '/' && s[i + 1] === '/') {
			const end = s.indexOf('\n', i);
			blank(i, end < 0 ? s.length : end);
			i = end < 0 ? s.length : end;
		} else if (c === '/' && s[i + 1] === '*') {
			const end = s.indexOf('*/', i + 2);
			const to = end < 0 ? s.length : end + 2;
			blank(i, to);
			i = to;
		} else if (
			c === '/' &&
			(prevChar(s, i).c === '' || '(,=:[!&|?{};'.includes(prevChar(s, i).c))
		) {
			// A regex literal: up to the closing slash outside a character class.
			let j = i + 1;
			let inClass = false;
			while (j < s.length && s[j] !== '\n' && (inClass || s[j] !== '/')) {
				if (s[j] === '\\') j++;
				else if (s[j] === '[') inClass = true;
				else if (s[j] === ']') inClass = false;
				j++;
			}
			blank(i, j + 1);
			i = j + 1;
		} else i++;
	}
	return out.join('');
}

/**
 * Names of the functions a script defines that send a request (`function api(`, `const api = (...) =>`):
 * the body calls `fetch` or an earlier such function. A function that only navigates (`go('/about')`)
 * is not an API call.
 */
function localFunctions(s: string): Set<string> {
	const bodies = new Map<string, string>();
	const add = (name: string, bodyAt: number) => {
		const j = skipSpace(s, bodyAt);
		bodies.set(name, s.slice(j, s[j] === '{' ? blockEnd(s, j) : operandEnd(s, j)));
	};
	for (const m of s.matchAll(/\bfunction\s+([\w$]+)\s*\(/g))
		add(m[1], blockEnd(s, m.index! + m[0].length - 1));
	for (const m of s.matchAll(
		/\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:(function\b[^(]*\()|\([^)]*\)\s*=>|[\w$]+\s*=>)/g
	))
		add(m[1], m[2] ? blockEnd(s, m.index! + m[0].length - 1) : m.index! + m[0].length);
	const names = new Set<string>();
	const calls = (body: string, name: string) =>
		new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*\\(`).test(body);
	for (let grown = true; grown;) {
		grown = false;
		for (const [name, body] of bodies) {
			if (names.has(name)) continue;
			if (/\bfetch\s*\(|XMLHttpRequest/.test(body) || [...names].some((n) => calls(body, n))) {
				names.add(name);
				grown = true;
			}
		}
	}
	return names;
}

/** The callee of the argument list whose `(` is at `open`: `fetch`, `api`, or null for a member call. */
function calleeAt(s: string, open: number): string | null {
	const m = /([\w$.]+)\s*$/.exec(s.slice(Math.max(0, open - 80), open));
	if (!m) return null;
	const name = m[1];
	if (name === 'fetch' || name === 'window.fetch') return 'fetch';
	return name.includes('.') ? null : name;
}

/** The method of a call: the literal argument before the path, `method:` in the fetch options, else GET. */
function methodOf(s: string, argStart: number, argEnd: number, open: number): string | null {
	const before = s.slice(open + 1, argStart);
	const lit = /(['"`])(\w+)\1\s*,\s*$/.exec(before);
	if (lit && METHODS.includes(lit[2].toUpperCase())) return lit[2].toUpperCase();
	if (before.trim() !== '') return null;
	const close = blockEnd(s, open);
	const rest = s.slice(argEnd, close);
	const opt = /\bmethod\s*:\s*(['"`])(\w+)\1/.exec(rest);
	if (opt) return opt[2].toUpperCase();
	// `api('/x', 'POST', body)`: a method name as the next argument.
	const next = /^\s*,\s*(['"`])(GET|POST|PUT|PATCH|DELETE)\1/i.exec(rest);
	if (next) return next[2].toUpperCase();
	// `method: m` or the shorthand `{ method }`: a variable, so any method.
	return /\bmethod\b/.test(rest) ? null : 'GET';
}

/**
 * The paths a script calls: an argument of `fetch` or of a function the script defines that is a
 * string starting with `/`, joined with what it is concatenated with (`'/api/rooms/' + id`), an
 * expression read as a parameter.
 */
function pathsIn(raw: string): { raw: string; index: number; method: string | null }[] {
	const body = stripComments(raw);
	const own = localFunctions(body);
	const out: { raw: string; index: number; method: string | null }[] = [];
	let i = 0;
	while (i < body.length) {
		if (!QUOTES.includes(body[i])) {
			i++;
			continue;
		}
		const start = i;
		const first = literalAt(body, i);
		i = first.end;
		const prev = prevChar(body, start);
		if (!first.text.startsWith('/') || first.text.startsWith('//')) continue;
		if (prev.c !== '(' && prev.c !== ',') continue;
		let text = first.text;
		for (let j = skipSpace(body, i); body[j] === '+'; j = skipSpace(body, i)) {
			const k = skipSpace(body, j + 1);
			if (QUOTES.includes(body[k])) {
				const next = literalAt(body, k);
				text += next.text;
				i = next.end;
			} else {
				text += '${x}';
				i = operandEnd(body, k);
			}
		}
		const after = body[skipSpace(body, i)];
		if (after !== ')' && after !== ',') continue;
		// The `(` of the argument list this path is in.
		let open = prev.c === '(' ? prev.at : -1;
		if (open < 0) {
			let depth = 0;
			for (let k = prev.at - 1; k >= 0; k--) {
				const c = body[k];
				if (')]}'.includes(c)) depth++;
				else if ('([{'.includes(c)) {
					if (depth === 0) {
						open = c === '(' ? k : -1;
						break;
					}
					depth--;
				}
			}
		}
		if (open < 0) continue;
		const callee = calleeAt(body, open);
		if (callee !== 'fetch' && !(callee && own.has(callee))) continue;
		out.push({ raw: text, index: start, method: methodOf(body, start, i, open) });
	}
	return out;
}

/** A path as a route pattern: no query, `${x}` as a parameter. Null for `/` and for a file such as `/style.css`. */
function asPattern(raw: string): string | null {
	// An expression glued to the end of a name (`'/api/tasks' + query`) is a query string or a suffix;
	// one inside a segment (`/a${x}b`) makes the whole segment a parameter.
	const p = raw
		.split(/[?#]/)[0]
		.replace(/([^/}])(\$\{x\})+$/, '$1')
		.split('/')
		.map((seg) => (seg.includes('${x}') ? ':p' : seg))
		.join('/');
	if (p === '/' || /\.[a-z0-9]+$/i.test(p) || /\s|</.test(p)) return null;
	return p;
}

/** The paths called from the scripts of a page text: every `<script>` block, or all of a `.js` file. */
export function pageCalls(text: string, whole = false): PageCall[] {
	const blocks = whole
		? [{ body: text, at: 0 }]
		: [...text.matchAll(SCRIPT)].map((m) => ({ body: m[1], at: m.index! + m[0].indexOf(m[1]) }));
	const starts = [0];
	for (let k = 0; k < text.length; k++) if (text[k] === '\n') starts.push(k + 1);
	const lineAt = (offset: number) => {
		let lo = 0;
		let hi = starts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (starts[mid] <= offset) lo = mid;
			else hi = mid - 1;
		}
		return lo + 1;
	};
	const out: PageCall[] = [];
	for (const { body, at } of blocks) {
		for (const { raw, index, method } of pathsIn(body)) {
			const path = asPattern(raw);
			if (path) out.push({ path, line: lineAt(at + index), method });
		}
	}
	return out;
}

const segments = (p: string) => p.split('/').filter(Boolean);
const isParam = (s: string) => s.startsWith(':');

/** Whether a called path fits a route: same segments, a parameter on either side matches one, `*name` the rest. */
function matches(call: string, route: string): boolean {
	const a = segments(call);
	const b = segments(route.replace(/[{}]/g, ''));
	const wild = b.findIndex((s) => s.startsWith('*'));
	if (wild >= 0) return a.length > wild && b.slice(0, wild).every((s, i) => fits(a[i], s));
	const optional = segments(route.replace(/\{[^}]*\}/g, ''));
	return [b, optional].some((r) => r.length === a.length && a.every((s, i) => fits(s, r[i])));
}
const fits = (call: string, route: string) => call === route || isParam(call) || isParam(route);

const isRoutes = (f: ProjectText) =>
	f.path.startsWith('src/app/') && /(?<!\.test)\.ts$/.test(f.path);
const isPublicJs = (f: ProjectText) => f.path.startsWith('public/') && f.path.endsWith('.js');
const isPage = (f: ProjectText) =>
	(f.path.startsWith('public/') || f.path.startsWith('src/')) && /<script\b/.test(f.text);

/** Every page file with the paths it calls. */
const callsOf = (files: ProjectText[]) =>
	files
		.filter((f) => isPublicJs(f) || isPage(f))
		.map((f) => ({ file: f.path, calls: pageCalls(f.text, isPublicJs(f)) }));

/** The routes of src/app/; null when one file uses a form this scan does not read. */
function routesOf(files: ProjectText[]): Route[] | null {
	const app = files.filter(isRoutes);
	// A router built outside src/app/ is mounted from it, so its routes would be missing too.
	const code = files.filter((f) => f.path.startsWith('src/') && /(?<!\.test)\.ts$/.test(f.path));
	if (code.some((f) => UNREAD.test(f.text))) return null;
	return app.flatMap((f) => routesIn(f.text));
}

/** A drift item per page call that matches no route; nothing before src/app/ has routes. */
export function pageRouteDrift(files: ProjectText[]): DriftItem[] {
	const routes = routesOf(files);
	if (!routes || routes.length === 0) return [];
	const known = [...new Set(routes.map((r) => r.path))].join(', ');
	return callsOf(files).flatMap(({ file, calls }) =>
		calls
			.filter((c) => !routes.some((r) => matches(c.path, r.path)))
			.map((c) => ({
				kind: 'changed' as const,
				name: 'page calls',
				file,
				line: c.line,
				details: [`the page calls ${c.path}, but no route in src/app/ matches it; routes: ${known}`]
			}))
	);
}

/**
 * The `/api` routes no page script calls with that method, as `METHOD path`: a page that cannot do
 * a use case its API offers (the to do page could only list). A call whose method is a variable
 * counts for every method. `/api/config` is read, not driven by a control, and never listed. Empty
 * without a page.
 */
export function unusedApiRoutes(files: ProjectText[]): string[] {
	const calls = callsOf(files).flatMap((f) => f.calls);
	const routes = routesOf(files);
	if (calls.length === 0 || !routes) return [];
	return routes
		.filter((r) => (r.path.startsWith('/api/') || r.path === '/api') && r.path !== '/api/config')
		.filter(
			(r) => !calls.some((c) => (c.method ?? r.method) === r.method && matches(c.path, r.path))
		)
		.map((r) => `${r.method} ${r.path}`);
}
