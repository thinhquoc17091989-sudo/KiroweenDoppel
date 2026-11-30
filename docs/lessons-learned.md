# Doppel: difficulties and lessons learned

2026-11-19 · Thinh Lam

Doppel lets a person review and approve the architecture Kiro proposes before any code is written. The hard part was rarely drawing boxes: it was the seams between Kiro, the reviewer and the machine, where things failed silently. These are working notes for the final write-up: new lessons go in the log at the end as we find them.

## Working with Kiro: hooks, the CLI and steering

Kiro's integration points looked documented and simple. Each one turned out to have a rule we only found by watching it fail, usually without any error.

| Difficulty | What happened | Lesson |
| --- | --- | --- |
| The IDE and the CLI read different hook files | The IDE reads `*.kiro.hook`; the CLI is documented to read `.kiro/hooks/*.json`. We shipped one format, so approving produced no code, twice, and the hook still showed in the IDE's list. | Write both formats, and test what setup writes, not this repo's own copy. |
| The CLI ignored workspace hooks entirely | Kiro CLI 3.5.0 loaded no hooks from `.kiro/hooks` on either engine, even with the folder trusted. A probe hook that logs on start proved it; the agent started with an empty hook list. Hooks inside an agent file (`.kiro/agents/*.json`) fired every time. | Probe the real runtime with a hook that writes a file. Docs describe intent, not the installed build. |
| A hook can act, but not always talk | Output from a prompt hook reaches Kiro; output from an after-tool hook does not. | Put anything Kiro must know in the prompt hook (the drift report); after-tool hooks only start things. |
| File hooks ignore files Kiro did not write | Approving in Doppel wrote `architecture/*.md`, but Kiro's file hook only fires for Kiro's own saves, so no code was generated. The hint was already in our own drift hook's description. | Make the human step an explicit button ("Generate code") instead of hoping a hook notices. |
| Heavy CLI users have their own agents | A `doppel` agent replaces the user's agent, with its tools, permissions and context. | Ship the agent for default users, plus a command that merges only Doppel's two hooks into an existing agent and can remove them. |
| Steering include did not expand a glob | `#[[file:architecture/*.puml]]` expands to nothing, so every new project fed Kiro no architecture and showed "1 problem". It was fixed in this repo but not in the template `doppel init` writes. | The template is the product. Fix and test `runInit`'s output. |
| Steering and importer disagreed | Steering asked Kiro for five node shapes while the importer read two. | Change the instructions to the agent and the parser that reads its output together, in one change. |

## Making diagrams readable: layout, crossings, labels

A reviewer can only approve what they can follow. Kiro's real designs had 6 to 22 blocks and up to 2 links per block, and every layout engine we tried tangled somewhere. What finally worked was measuring readability and letting the numbers choose.

| Difficulty | What happened | Lesson |
| --- | --- | --- |
| One engine is never best for every diagram | Doppel's own layout won some diagrams and lost others badly; ELK (an open-source layered layout engine) was the reverse. | "Auto" draws each diagram several ways, measures each drawing and keeps the best, so it is never worse than the old engine. |
| The score chose the wrong drawing | On a clinic overview Kiro drew, Auto picked a one-column drawing because it was larger. It ignored 1,833 px of lines drawn on top of each other and three slanted lines. | Every way a reader gets lost must be counted: crossings, lines through blocks, lines through labels, shared trunks, slants. An unmeasured flaw will win. |
| A line checked at 5 points missed a label | Label clashes were sampled at five points per segment, so a long line through a 14 px label counted as clear. | Measure geometry exactly; sampling hides exactly the cases that matter. |
| Dense diagrams cannot be untangled | Above about 1.25 links per block, every engine crossed lines or looped them round the edge. | Replace the worst lines with lettered connectors (A, B, ...), re-lay out, repeat until nothing crosses. Reviewers preferred letters to crossings. |
| A router fix slanted the stub | Moving a segment around a block dragged the line's first stretch sideways. A first fix looped forever and ran out of memory. | Fix with a bounded clean-up pass (one corner per slanted stretch), not by inserting points while iterating. |
| Labels pushed blocks apart | ELK reserved each label's full width: one 250 px label spread a six-block overview to 79%. | A compact variant lays out without labels, wraps long labels at a word, then places them; it took that overview from 79% to 107%. |
| Too many lines between subsystems | One subsystem diagram (trips) had 18 crossings. | Draw blocks from the level above as "pills" on the frame edge: 18 crossings became 1. |

Open issue: in the tightest layouts a few labels still have a line running behind them. A background halo keeps the text readable.

## The review experience

| Difficulty | What happened | Lesson |
| --- | --- | --- |
| Approve lost approved work | Approve overwrote the diagram with the proposals file, dropping approved blocks the proposal did not mention. | A proposal is a delta, laid over the approved diagram; approving merges it. |
| Requirements looked unexplained | Kiro states requirements once on the overview; a subsystem only tags blocks with ids, so clicking R1 said "no statement written". | Read context from the levels above, and say where it came from ("stated in ride-hailing"). |
| A proposal arrived behind other windows | Kiro wrote the proposal; the review was open but hidden, and showed the old diagram. | Bring the review to the front and open the diagram the proposal is for, unless that would discard unapproved edits. |
| A stale status stuck | The page checked the Kiro CLI once at load, so "CLI missing" stayed after it was installed. | Re-check external state on refresh and on focus. |
| Three displays agreed on a false answer | A state machine was parsed as a component diagram: empty canvas, "0 elements", empty source tab. It looked exactly like the agent had written nothing. | When every view derives from one parse, one bug fools all of them; keep the raw file text visible. |
| Too many controls | Users found the toolbar confusing. | Mock up 3 options as HTML, let the user pick, then build; it settled each argument in one round. |

## Packaging and the environment

| Difficulty | What happened | Lesson |
| --- | --- | --- |
| Installing broke what the repo hid | Shipped code imported devDependencies; Node refuses to strip TypeScript under `node_modules`. | Install the packed tarball into a clean project and run it before calling it done. |
| Upgrades broke hooks silently | Setup writes absolute paths into the extension's versioned folder; the next version deletes it and the hooks never fire. | Repoint project hooks and the user's own CLI agents on every activation. |
| Mapped network drive killed the server | `fs.watch` fails with an unhandled async error event. | Treat watching as a convenience: catch the error and degrade to a warning. |
| Corporate network broke Kiro's chat | Kiro's chat panel would not load. Ruled out Doppel (fails with it disabled, empty folder), proxy settings and trust; Kiro's docs describe TLS-inspecting proxies resetting its post-quantum key exchange. | Isolate first (disable, empty folder), read the logs, test each hop with curl. Note: still unresolved when written. |
| The Kiro CLI vanished | `kiro-cli.exe` disappeared from disk overnight; only its data folder remained. | Check the binary and `whoami` before blaming code; surface "CLI missing" clearly in the UI. |
| Licensing | ELK is EPL-2.0; PlantUML's jar must never be bundled; Doppel must be a clean implementation. | Generate THIRD-PARTY-NOTICES from what the bundler actually ships, not from a hand list. |

## Building with AI coding agents

| Difficulty | What happened | Lesson |
| --- | --- | --- |
| Tests passed, the app was wrong | Several fixes passed every unit test but looked wrong on screen. | Check every visual change in the real page (headless Edge screenshots on a copy of a test project), not only in tests. |
| Two agent sessions in one repo | A second Claude session edited the same layout files and bumped the same version number while we worked. | Agree file ownership up front, announce edits to shared files, and let one session build and package. |
| Shell quoting corrupted edits | Heredocs mangled backslashes (`\n`, `\s`) in code and test scripts. | Use the editor tool for code with backslashes; distrust output from a script that went through the shell. |
| An "obvious" fix made things worse | Counting connector circles as label obstacles counted each connector's own letter as a clash, so crossings came back. | Re-measure every diagram after a scoring change, and read the numbers, not just the pass/fail. |
| Real users' prompts are vague | A precise test prompt hid problems a hurried "design the architecture" prompt exposed. | Test with prompts written the way people really type them. |

## Lessons so far

1. Silent failure was the main enemy: hooks that never fire, steering that loads nothing, stale paths. Probe the real runtime and make failure visible.
2. Test what you ship (setup output, the packed extension, the installed CLI), not the copy in your own repo.
3. For readability, measure it: count every way a reader gets lost, and let the score pick between layouts.
4. A human approval step must be explicit, visible and brought to the person, or it gets skipped.
5. Show options as mockups early; one round of choosing beats rounds of rework.

## Log (add new lessons here)

| Date | Lesson | Area |
| --- | --- | --- |
| 2026-11-19 | Kiro CLI runs hooks only from agent files, not `.kiro/hooks`. | Kiro CLI |
| 2026-11-19 | Crossings should cost more than lettered connectors; reviewers prefer letters. | Layout |
| 2026-11-19 | Kiro chat fails behind the corporate proxy even with Doppel off; root cause still open. | Environment |
| 2026-11-20 | Kiro defaults to TypeScript unless something asks; the platform has to be decided and approved before code, per box, not per block. | Platform |
| 2026-11-20 | Trace code by its `@doppel` markers, not by file names: once the platform picks the language, `src/<id>.ts` traces nothing. | Traceability |
| 2026-11-20 | Python heredocs through Git Bash eat backslashes in JS regexes; write code containing `\` with the Write/Edit tools. | Tooling |
| 2026-11-20 | The Kiro service can drop a long generation mid-run; `kiro-cli chat --resume` continues the same conversation with nothing lost, which a visible terminal makes easy. | Kiro CLI |
| 2026-11-20 | Watching the file the agent edits shows every half-done version; let it draft elsewhere and publish once through a checked tool, and treat "turn ended" as the signal for anything left behind. | Workflow |
| 2026-11-20 | The IDE only knows its own terminals; to reach the CLI a person actually uses (e.g. an external Command Prompt), find kiro-cli by its working folder and type into its console (AttachConsole + WriteConsoleInput). | Kiro CLI |
| 2026-11-21 | Existing projects: map by Code patterns (no markers in old code), snapshot file hashes at approval (no git needed), and let Kiro update the diagram from what changed. Approving a design change must not mark the block's code up to date; approving an update from code must. | Existing code |
| 2026-11-21 | Running the real thing finds what unit tests don't: a table row named by a block's label, data-file blocks, `-` meaning "no code", and stale generated-code records all surfaced only in the Python/Java/C++ runs. | Evaluation |
| 2026-11-21 | A rival process changing code with Doppel out of reach is the honest test of detection: fingerprints found every changed block and new package; the failures were in Doppel's plumbing (BOM, publish overwriting earlier proposals), found only by running it. | Evaluation |
| 2026-11-21 | A diagram history shows *what* each version is, not what changed or why; version 1 is easy to read, versions 2 and 3 are not. Store versions as whole diagrams (never as deltas over today's design), keep the request and Kiro's reason with each, and explain a version by the requirements it delivers and where removed blocks went (traced through the code map). | Review UX |
| 2026-11-21 | Test where the tool is weak before changing it: three projects built to hit its thin spots (code by layer, firmware timing, event-linked services) found a defect that hit every project (a reorganisation cannot be approved: proposals never remove blocks), invisible config wiring, and new dependencies reported only as "a file changed". The eval's own approve step had hidden the first. | Evaluation |
| 2026-11-22 | Ghost mode: most "what next" suggestions are fixed rules (a signal needs a reader, an outside system needs a port) and cost no tokens; Kiro is asked only when the reviewer asks, or once after several changes and a pause, and is sent only what changed. Before asking, save the on-screen draft into the proposals file: Kiro's answer reloads the page, and unsaved edits would be lost. | Kiro cost |
| 2026-11-22 | The six core kinds stay fixed because review and generation depend on them; a field's words (SW-C, SOME/IP event) live on top as packs and a `%% type:` subtype line, which Mermaid ignores. Running `sync-own-kiro` showed this repo's own .kiro several steering versions behind. | File format |
| 2026-11-23 | Rule-based "next block" hints guessed from a block's name and were wrong too often to be worth the attention: Ghost mode now shows only Kiro's proposals. Links drawn dot to dot lost their dots on busy blocks (a SOME/IP event with three subscribers) because a fan of three or more became one bus trunk, which has no ends to pin; drawing by hand, every link is its own line. | Ghost mode |
| 2026-11-23 | Kiro is slow (seconds to minutes), so make its work run beside the designer instead of in front of them: "Generate inner diagram" puts a block's inside in its own draft (drafts/<diagram>/<block>.md), and marks the block while Kiro works (a pane showing it fill in beside the diagram was dropped: the block's open button is enough); one CLI answers one request at a time, so further requests queue. A brief written before drawing is kept in the file as `%% brief:` lines, which Mermaid ignores and Kiro reads with every request. | Ghost mode |
| 2026-11-23 | Layered layout puts every block one row below its caller, so chains and two-way partners came out as one tall column, and Auto chose it because using a wide screen was worth almost nothing in its score. A designer's rules (partners share a row, chains snake across, wide fans wrap under the gaps, parents centred over children) became one more candidate, and the score now costs a drawing the wrong shape for the pane; a short shared start of two lines from one block is a fork, not one line. | Layout |
| 2026-11-26 | Drilling into code stops being useful at one module: asked for the inside of `car_door.c`, Kiro drew a diagram of one block and the same state machine a level down. Doppel now counts a block's source files (headers, tests and `__init__.py` left out): several get a component diagram, one gets behaviour views (state, sequence, activity) chosen from the code. Kiro must also be told which views exist, or it draws a state machine again under the block that drives it, and given a bar ("a decision, a loop, two other blocks, more than two states"), or it writes three-step flows of a lookup. Self-tested on a Python and two C projects (67 and 94 files), three levels deep. | Inner diagrams |
| 2026-11-26 | Self-testing on real Kiro output found two reader bugs no unit test had: activity flows written as chains (`A --> B --> C`) lost every edge, and a subsystem a BMS called Platform (`bms-firmware/platform.md`) was read as the Platform tab. | File format |
| 2026-11-28 | Matching a step's words to code identifiers could not make "go to the code" reliable: on the drone's activity views about half the steps were not found and several landed on the wrong line ("No waypoints?" went to a struct field; "First valid sample?" is `if !self.initialised`, which shares no word with it). The author of a view already knows the line, so it now records it (`%% at: update | if !self.initialised {`, found by text, with the function when the line repeats) and the word search is only the fallback. Found by running every node of the real views through the right-click lookup, not by unit tests. | Code mapping |
| 2026-11-28 | A layered layout cannot compact itself: ELK keeps each column as wide as its widest row, and its own post-compaction threw "Invalid hitboxes" on our subsystem drawings. Doppel now slides whole columns on along the flow and squeezes out strips that only straight runs cross: the drone's Flight application went from 1466 to 1068 wide. Two things it had to learn: a block slid on alone left its column ragged for nothing (now a column moves as one, and only when that frees a strip), and squeezed labels can lose a layout its ranking, so the pills came off the frame (now compaction is a trial, kept only where the labels are no worse off). | Layout |
| 2026-11-29 | A chat with Kiro stays on one machine, so when a colleague changes code the reason is lost; their commits are the record the whole team shares. Doppel now reads, per changed block, the commits since the diagram's approval (`--first-parent`, so a merged pull request is one entry, titled by its PR title, not "Merge pull request #7 from ben/oversize") and hands them to Kiro, which wrote one line per block citing hashes and, unasked, read the branch commits behind a merge and said which commits changed no design ("20 Signal DB commits only add comments"). A long run of alike commits by one person had to be folded into one entry, or it crowded out the one that mattered. Self-tested with four people's commits on the Java baggage and C BMS projects. The same test found that publishing refused any update while some approved diagram was over the size limit, even one the update did not touch; now only the proposal's own diagrams can hold it back. | Team, drift |
| 2026-11-30 | In the IDE, code is mostly written by Kiro running a spec's tasks, not by Doppelgeist's Generate, so Doppelgeist only knew Generate's builds: a design approved before any code, then built from its tasks, came up as drift, and Compare called that version "not built yet". A block still to be built is now never drift, and when Kiro records it with update-trace for the design as approved, its code is the version's; once committed, the commit is the version's code, as Generate's is, even if it was committed before the review was opened. Self-tested headless on two new apps (a haunted ride's queue, a webhook relay) through Spec mode, two drafts, approval and "run all tasks": Kiro marked and recorded all 15 blocks unasked, and a hand edit afterwards was the only drift. The same run found that a design grown past ten blocks moves its parts into a diagram of their own, which Compare had counted as every block new and six gone; blocks are now matched across diagrams. | Spec mode, drift |
| 2026-11-30 | Each view that drew a version of a diagram laid it out on its own: the review, Compare's two sides, its drawing of a change in words only, and the peek in its report. Every fix to one (keep the blocks in place, keep the connectors, keep the engine's lines) left another showing the same version differently, found by eye one screen at a time. Now one function answers "how does the review draw this version": the version shown is the review's very drawing, any other is arranged as the review arranges it when stepped back to and drawn by the review's own layout code. A test pins that the Compare views ask it and lay out nothing themselves; in the page, both demo projects drew every version identically in the review, in Compare and in the peek. | Compare, layout |
