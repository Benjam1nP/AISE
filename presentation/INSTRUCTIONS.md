# Presentation: what goes on the slides

Source: `docs/context/project_requirements.md` (§5 grading criteria, §10 presentation). Architecture facts: `ARCHITECTURE.md`.

## Rules

- In person, December 7 or 14, 2026. **About 12 minutes**, then Q&A. The limit is strict: overrunning costs points.
- **Live demo required** on at least one showcase project. A recorded video is a fallback only, and must be announced as such.
- Graded on clarity, timing, the live demo and the answers to questions. The criteria C1 to C7 have equal weight.
- Most of the demo time goes to the phases **before and after** code generation. Code generation earns no credit on its own.

## Slide plan (about 12 minutes)

| #   | Slide                         | Time | Content                                                                                                                                                                                             |
| --- | ----------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Title                         | 0:15 | Project name, one line description, both names, course, date                                                                                                                                        |
| 2   | Problem and idea              | 1:00 | AI writes code well; the "wings" (requirements, design, tests, deployment, maintenance) are the hard part. Our answer: design first, developer approves every phase, every artefact traceable by ID |
| 3   | Architecture (required, C4)   | 1:30 | One diagram, see below                                                                                                                                                                              |
| 4   | One ID through every artefact | 0:45 | Artefact storage and sync as one chain: REQ → UC/SEQ/DSN → `@trace` in code → test, the drift check between design and code, the JSON model as source of truth. Sets up demo step 2                 |
| 5   | Workflow P1 to P7             | 0:30 | The seven phases as one strip with the approval gate between them; this slide is the map for the demo                                                                                               |
| 6   | Live demo                     | 6:00 | Switch to the app, see the demo script below. No slides during the demo                                                                                                                             |
| 7   | Showcases and limits (C6)     | 1:15 | Small / medium / larger (to do, booking, auction): what worked, where it broke and why                                                                                                              |
| 8   | Lessons learned               | 0:30 | Two or three honest points: where AI helped, where it failed                                                                                                                                        |
| 9   | Thanks / Q&A                  | 0:15 | Repo link, names                                                                                                                                                                                    |

Keep a hidden backup slide after slide 9 with screenshots of every demo step, in case the live demo breaks.

## Slides 3 and 4: architecture, storage and sync (required content)

Slide 3 is one diagram plus short labels, no paragraphs; slide 4 covers the last point. Together they must answer:

- **Which agents exist and what each one does**: requirements (P1), design (P2/P3), code agent and code workers (P4), test agent and test workers (P5), deploy (P6), maintenance (P7), gate summary
- **Which LLMs and why**: Sonnet 5.5 for the phase agents, Haiku 5.5 for the parallel workers and the gate summary (cheap, one file each, escalates to Sonnet on attempt 3), Opus 5.5 for maintenance (reasons over all artefacts at once)
- **Tools / MCP**: one tool registry with zod-validated tools and per-agent scopes, served in process to our agents and over stdio as an MCP server
- **How agents communicate**: through the orchestrator and the shared artefacts in `.aise/`, not by chatting with each other; events go to the UI over SSE
- **Artefact storage and sync**: JSON design model as the source of truth, Mermaid rendered from it (agents never write Mermaid), shared IDs (REQ, UC, SEQ, DSN) and `@trace` comments in the code, hashes that mark phases stale, `detect_drift` for code vs. design

## Demo script (slide 6): 6:00, planned 5:15

Run on the to do showcase in three gitignored scratch copies that `npx tsx scripts/demo-reset.ts`
rebuilds (stop the dev server first, then start it again): `demo-new` (blank), `demo` (the
showcase plus ticket TCK-002 already triaged) and `demo-design` (the showcase plus one design
change already made). Open `demo-new` in tab A and `demo` in tab B before the talk.

Rule: nobody waits for an LLM. Live LLM calls vary from 10 to 45 s (measured below), so each one
runs while the presenter shows something else. Anything that takes longer than that is prepared.

| #   | Time | Where         | What to do                                                                                                                                                                                                             | Proves               |
| --- | ---- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 1   | 0:15 | A `demo-new`  | Paste "I want a small app to keep track of my tasks." and Send. Switch to tab B at once                                                                                                                                | P1, C1               |
| 2   | 1:00 | B `demo`      | Requirements, open REQ-009 (Task due date): its trace lists use cases, sequences, classes, code lines and tests. Click SEQ-002 (Diagrams, Sequence), then `TaskService.ts:20` (Code, `@trace`); the chip leads back    | P2, C5               |
| 3   | 0:25 | A             | The agent asked questions instead of guessing (platform, accounts, task fields, storage). Answering them is not shown                                                                                                  | P1, C1               |
| 4   | 0:15 | B, Deploy tab | Dockerfile, `compose.yaml`, `RUN.md`, deploy check Passed                                                                                                                                                              | P6, C1               |
| 5   | 0:50 | B, Tests tab  | In the editor change `task.dueDate < today` to `<=` in `TaskService.isOverdue`. Run tests: 1 red (REQ-010 AC4), tests grouped by use case. Explain failures; while it runs, read the failing assertion. Then Apply fix | P5, C7               |
| 6   | 0:40 | B, Tickets    | While Apply fix runs: TCK-002 "Clear all done tasks", triaged, its plan across REQ, UC, DSN and files with Approve plan. Then TCK-001 (done): the due date change through all artefacts and its change report          | P7, C2 (requirement) |
| 7   | 0:15 | B, Tests      | Run tests: all green again                                                                                                                                                                                             | C7                   |
| 8   | 0:50 | B, P4         | In the editor add a method `countOpen` to `TaskService`. Check again: drift on DSN-007. Open drift ticket: the plan offers both directions. Not executed                                                               | C2 (code)            |
| 9   | 0:45 | `demo-design` | P2 chat: "Rename the class TaskStore to TaskRepository". Class and sequence diagrams show TaskRepository, the review ran in P3, P4 is Stale                                                                            | P3, C2 (design)      |

If typing an edit fails: `npx tsx scripts/demo-reset.ts --apply bug` (step 5) or `--apply drift`
(step 8). Do step 8 only after step 7 is green.

On the backup slide only (too slow or not graded): answering and approving P1, asking "why" about
a diagram, a P7 ticket propagating live (about 5 minutes and $0.80), P4 code generation.

### Measured (2026-11-28, dev server, three runs)

| Step | Wait                     | Measured                         |
| ---- | ------------------------ | -------------------------------- |
| 1    | P1 first turn            | 9.7 s, 10.9 s, 43.0 s            |
| 5    | Run tests (Docker)       | 3.6 s, 7.0 s                     |
| 5    | Explain failures         | 11.5 s, 16.3 s, 24.8 s           |
| 5–6  | Apply fix                | 23.3 s, 29.5 s, 41.5 s           |
| 7    | Run tests                | 5.2 s, 5.9 s, 5.1 s              |
| 8    | Check again              | 5.4 s                            |
| 8    | Drift ticket triage      | 13.4 s, 18.0 s                   |
| (6)  | P7 triage, if live       | 28.8 s: prepared instead         |
| (9)  | Design change and review | 43.2 s, 71.8 s: prepared instead |

API cost of one full run: $0.22 (P1 $0.015, Explain $0.011, Apply fix $0.046, drift triage
$0.148). Recording the overlays once cost $0.33.

### When the showcase changes

The overlays in `presentation/demo/overlay/<project>/` replace whole files of the copy, and
`test/demo-reset.test.ts` fails when they no longer match `showcases/todo`. Record them again:
reset, start the dev server, open the TCK-002 ticket in `demo` (title "Clear all done tasks",
description: one button removes all done tasks after a confirmation, nothing when none is done)
and send the rename in the `demo-design` P2 chat, then copy the files that differ from
`showcases/todo` (`diff -rq`) into the overlay folders.

## Before the presentation

- Start Docker Desktop (tests and deploy need it). Run `npx tsx scripts/demo-reset.ts`, then start the dev server and open the two tabs. Run tests once in a throwaway reset so the runner image is warm.
- Check the API key, and put a second key in `ANTHROPIC_API_KEY_FALLBACK` in `.env`. It takes over when the main key is rejected (401) or rate limited (429); checked live on 2026-11-28. It does not take over for an empty credit balance (400) or a network failure.
- Rehearse with a timer. Every demo step must fit its slot; skip, never rush.
- Record the fallback video of the full demo.
- Prepare answers for the Q&A: why our own agent loop instead of a framework, why JSON design model instead of Mermaid, cost per run, what breaks on the larger showcase.

## Slide style

- One message per slide, few words, large font. The diagrams on slides 3 and 4 must be readable from the back of the room.
- Show the product, not the code: screenshots of the UI beat code listings.

## Rebuilding the deck

`AISE-presentation.pptx` is generated by `build_deck.py` from the HSG template, which is gitignored: copy `PPM_Talk_HSG_final.pptx` into `presentation/template/` first. Then, from `presentation/`:

```sh
python3 -m venv ../.venv && ../.venv/bin/pip install python-pptx
../.venv/bin/python build_deck.py template/PPM_Talk_HSG_final.pptx AISE-presentation.pptx
```

Edits made by hand in PowerPoint (screenshots, final numbers) are lost on a rebuild; change the script instead, or stop rebuilding once the hand edits start.
