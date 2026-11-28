import { describe, expect, it } from 'vitest';
import { pageCalls, pageRouteDrift, routesIn, unusedApiRoutes } from './page-routes';

const app = `
app.get('/health', (_q, r) => r.json({ status: 'ok' }));
app.get('/api/tasks', list);
app.post("/api/tasks", add);
app.patch(\`/api/tasks/:id\`, edit);
app.delete('/api/tasks/:id', del);
cache.get('/not-a-route');
`;

// The first page of the to do showcase run (#64): it fetched /tasks while the API is /api/tasks.
const broken = `const html = \`<!doctype html><html><body><ul id="list"></ul>
<script>
async function load() {
  const response = await fetch('/tasks');
}
</script></body></html>\`;`;

const fixed = `<html><head><link rel="stylesheet" href="/style.css"></head><body><script>
async function call(method, url, body) { return fetch(url, { method, body }); }
const r = await fetch('/api/tasks');
await call('PATCH', '/api/tasks/' + t.id, { done: true });
await call('DELETE', \`/api/tasks/\${t.id}\`);
await fetch('/api/tasks?x=1', { method: 'POST', body: '{}' });
location.href = '/';
</script></body></html>`;

const page = (script: string) => `<html><body><script>\n${script}\n</script></body></html>`;
const drift = (script: string, routes = app) =>
	pageRouteDrift([
		{ path: 'src/app/app.ts', text: routes },
		{ path: 'public/index.html', text: page(script) }
	]).map((d) => d.details[0].split(',')[0]);

describe('page routes (#64)', () => {
	it('reads the routes registered on app', () => {
		expect(routesIn(app)).toEqual([
			{ method: 'GET', path: '/health' },
			{ method: 'GET', path: '/api/tasks' },
			{ method: 'POST', path: '/api/tasks' },
			{ method: 'PATCH', path: '/api/tasks/:id' },
			{ method: 'DELETE', path: '/api/tasks/:id' }
		]);
	});

	it('reads the paths and methods a page script calls, skipping / and files', () => {
		expect(pageCalls(fixed).map((c) => `${c.method} ${c.path}`)).toEqual([
			'GET /api/tasks',
			'PATCH /api/tasks/:p',
			'DELETE /api/tasks/:p',
			'POST /api/tasks'
		]);
		expect(pageCalls(broken)).toEqual([{ path: '/tasks', line: 4, method: 'GET' }]);
	});

	it('flags a page call that matches no route, as in the to do run', () => {
		const files = [
			{ path: 'src/app/app.ts', text: app },
			{ path: 'src/task-app/PageController.ts', text: broken }
		];
		expect(pageRouteDrift(files)).toEqual([
			{
				kind: 'changed',
				name: 'page calls',
				file: 'src/task-app/PageController.ts',
				line: 4,
				details: [
					'the page calls /tasks, but no route in src/app/ matches it; routes: /health, /api/tasks, /api/tasks/:id'
				]
			}
		]);
	});

	it('ignores routes registered in a test file under src/app/', () => {
		const files = [
			{ path: 'src/app/app.ts', text: app },
			{ path: 'src/app/app.test.ts', text: "app.get('/tasks', stub);" },
			{ path: 'src/task-app/PageController.ts', text: broken }
		];
		expect(pageRouteDrift(files)).toHaveLength(1);
	});

	it('passes the fixed page and ignores strings outside a page', () => {
		const files = [
			{ path: 'src/app/app.ts', text: app },
			{ path: 'public/index.html', text: fixed },
			{ path: 'src/a/Service.ts', text: "fetch('/tasks');" }
		];
		expect(pageRouteDrift(files)).toEqual([]);
	});

	it('counts only paths passed to fetch or to a function of the page', () => {
		expect(
			drift(`const API = '/api';
el.textContent = '$' + p + '/night';
el.textContent = done + '/' + total;
if (url.startsWith('/api/')) x = url.replace('/api', '');
const ws = new WebSocket('ws://' + location.host + '/ws');
fetch(API + '/tasks');
history.pushState({}, '', '/elsewhere');`)
		).toEqual([]);
		expect(
			drift(`function api(m, p) { return fetch(p, { method: m }); }\napi('GET', '/nope');`)
		).toEqual(['the page calls /nope']);
	});

	it('skips comments and regex literals, so a quote in them hides nothing', () => {
		expect(drift(`// don't call the old path\nfetch('/old');`)).toEqual(['the page calls /old']);
		expect(drift(`const re = /'/g; /* '/x' */\nfetch('/old');`)).toEqual(['the page calls /old']);
		expect(drift(`// fetch('/commented');`)).toEqual([]);
	});

	it('matches wildcard and optional segments', () => {
		const routes = "app.get('/files/*splat', f);\napp.get('/api/items{/:id}', g);";
		expect(
			drift(`fetch('/files/a/b/c'); fetch('/api/items'); fetch('/api/items/' + id);`, routes)
		).toEqual([]);
	});

	it('says nothing without routes or with route forms it does not read', () => {
		expect(pageRouteDrift([{ path: 'public/index.html', text: page("fetch('/x')") }])).toEqual([]);
		expect(
			drift("fetch('/api/x')", "const r = Router(); r.get('/x', h); app.use('/api', r);")
		).toEqual([]);
		expect(drift("fetch('/b')", "app.get(['/a', '/b'], h);")).toEqual([]);
	});

	it('does not flag query strings, navigation helpers or routes it cannot read', () => {
		expect(drift("fetch('/api/tasks' + (q ? '?q=' + q : ''))")).toEqual([]);
		expect(drift("fetch('/api/tasks' + query)")).toEqual([]);
		expect(drift("function go(p) { history.pushState({}, '', p); }\ngo('/about');")).toEqual([]);
		expect(
			drift("const api = (p) => fetch(p);\nconst get = (p) => api(p);\nget('/tasks');")
		).toEqual(['the page calls /tasks']);
		expect(drift("fetch('/api/x')", "app.all('/api/x', h); app.get('/health', h);")).toEqual([]);
		expect(drift("fetch('/api/x')", "app.get(PATH, h); app.get('/health', h);")).toEqual([]);
		expect(drift("fetch('/api/x')", "app.use('/api', r); app.get('/health', h);")).toEqual([]);
		expect(
			pageRouteDrift([
				{ path: 'src/app/app.ts', text: "app.use(r); app.get('/health', h);" },
				{ path: 'src/task-app/r.ts', text: "const r = Router(); r.get('/api/x', h);" },
				{ path: 'public/index.html', text: page("fetch('/api/x')") }
			])
		).toEqual([]);
	});

	it('lists the /api routes the page never calls with that method, as in the list only page', () => {
		const files = (script: string) => [
			{ path: 'src/app/app.ts', text: `${app}\napp.get('/api/config', c);` },
			{ path: 'public/index.html', text: page(script) }
		];
		expect(unusedApiRoutes(files("fetch('/api/tasks')"))).toEqual([
			'POST /api/tasks',
			'PATCH /api/tasks/:id',
			'DELETE /api/tasks/:id'
		]);
		expect(unusedApiRoutes(files("fetch('/api/tasks', { method })"))).toEqual([
			'PATCH /api/tasks/:id',
			'DELETE /api/tasks/:id'
		]);
		expect(
			unusedApiRoutes(
				files("fetch('/api/tasks'); api('/api/tasks', 'POST'); function api(u, m) { fetch(u, m) }")
			)
		).toEqual(['PATCH /api/tasks/:id', 'DELETE /api/tasks/:id']);
		expect(unusedApiRoutes([{ path: 'src/app/app.ts', text: app }])).toEqual([]);
	});
});
