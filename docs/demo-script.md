# Demo video script (under 3 minutes)

The point to land: **start anywhere** (Kiro's Spec mode in the IDE, the Kiro CLI, or Doppelgeist itself), and whichever
way a change comes (a new requirement, or code changed on its own), Doppelgeist keeps the design and
the code together. One example throughout: the drone flight controller. Record each clip on its
own; cut every wait. Times are targets.

| # | Time | On screen | On-screen text |
|---|---|---|---|
| 0 | 0:00–0:08 | **The problem card**, in the same band as the step cards, with two small figures: the code getting new versions while the design stays at its first; requirements and blocks with no clear line between them. | **AI writes code fast. The design falls behind.** **The code gets patched. The design quietly goes wrong.** **Which part serves which requirement?** |
| 1 | 0:08–0:18 | The title card with the Doppelgeist icon, then four systems Kiro built, two seconds each: hotel (Python), baggage (Java), EV battery (C), drone (Rust). | **Kiro writes the code. Doppelgeist keeps you in charge of the design.** |
| 2 | 0:18–0:55 | **Start anywhere.** Three clips of about 12 s, each from an empty project: **(a) Kiro IDE, Spec mode**: Kiro writes the spec's design; Doppelgeist's hook asks it for the architecture, and the review opens with the diagram. **(b) Kiro CLI**: `kiro-cli chat --agent doppel`, ask for the architecture; the proposal opens in Doppelgeist. **(c) Doppelgeist**: open Doppelgeist, Ghost mode sketches the drone from a one-line brief (or draw a block by hand). | **Start in Kiro's Spec mode, in the CLI, or in Doppelgeist.** then, at the end, **Same review.** |
| 3 | 0:55–1:15 | **Review against the requirements.** The proposal inside the diagram (a new block dashed, a changed one amber). Open **Requirements**: 16 requirements, 16 covered, none without a block. Click **R12**: the blocks that serve it light up, the rest fade. Click the new block: its requirements, R11 and R12. Then **Approve**. | **Every requirement traced to the design, before anything is approved.** |
| 4 | 1:15–1:40 | **A requirement changes, from the CLI.** Paste: “Add a ground control station command link…”. Doppelgeist shows the proposal in place and the new requirements R11 to R16. Approve, then **Generate**: Kiro writes the code (cut to its end: 272 tests pass). | **A new requirement: designed first, then built.** |
| 5 | 1:40–2:20 | **The key moment; give it the most time.** **The code changes on its own, in the IDE or a plain CLI** (obstacle avoidance): no spec, no prompt. Doppelgeist's card: **Code changed since approved**, with the blocks that moved. **Ask Kiro to update the diagram**; the update arrives as a proposal (new Rangefinder and Avoidance blocks, R17 and R18); approve: the design matches the code again. | **The code changed, the design didn’t. Doppelgeist noticed.** |
| 6 | 2:20–2:45 | **Compare**, map to now: the timeline marks one version designed first (pencil) and one found in the code (magnifier), each with Kiro’s reason and who approved it. Then **Side by side** on Sensing: zoom, both sides follow, new blocks green. | **Every version: what changed, why, and who approved it.** |
| 7 | 2:45–2:58 | The closing card. | **Built with Kiro.** Six systems Kiro built, in C, Python, Java and Rust; two changes, one asked for and one found in the code; 331 tests passing. Steering, hooks, MCP, specs, a custom agent, the CLI; the repository URL. |

## Before recording

- Kiro already open and signed in, Doppelgeist installed, the window at the size you will record.
- Three empty projects for scene 2, each set up with Doppelgeist: one for Spec mode, one for the CLI,
  one for Ghost mode. Do a dry run of each first; Spec mode in particular (the hook that hands
  the design to Doppelgeist) has not been run since the last changes.
- Scene 3 and 4 need a project where change 1 is proposed, not yet approved; scene 5 needs the
  code changed after approval. Keep one copy of the drone project at each point.
- Have every request in the clipboard; never type on camera. Briefs:
  - Ghost mode: *“A quadcopter flight controller: sensors, estimation, control loops, a ground
    station link and a black-box log.”*
  - Scene 4: *“Add a ground control station (GCS) command link to the flight controller.”*
- Close notifications. Zoom the editor so code reads at 1080p. No music unless you hold the
  rights. Upload to YouTube as public.

## Voice-over (optional, one line per scene)

0. “AI writes code fast, and the design falls behind. The code gets patched, the design quietly goes wrong, and it gets hard to see which part serves which requirement.”
1. “Doppelgeist keeps me in charge of the design while Kiro writes the code. It is not tied to a technical domain or a programming language.”
2. “Start wherever you work: in Kiro’s Spec mode, in the CLI, or in Doppelgeist itself. It all lands
   in the same review.”
3. “Before approving, I check the design against the requirements: pick one, and the blocks that serve it light up. Nothing is left uncovered.”
4. “A new requirement: Kiro designs it first, I approve, then it writes the code.”
5. “Here the code changed and the design didn’t. Doppelgeist noticed, Kiro redrew it, and I decide whether it stands.”
6. “Compare shows every version, how it came about, and who approved it.”
7. “Six systems, two changes, the design still true to the code. Doppelgeist: open source, built on Kiro.”
