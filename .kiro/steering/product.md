# Doppelgeist: product steering

Doppelgeist lets people review an AI-proposed architecture as a diagram, approve it, and keep it as
text in git. Code and tests are then generated per approved block, traced to the requirements
they serve, and the diagram is kept true to the code afterwards.

## Vocabulary (use these words exactly)
- **Block** (element): one part of an architecture diagram, with its responsibility, the
  requirements it serves and, in an existing project, the code it maps to.
- **Proposal**: a change Kiro suggests, not yet approved. New blocks are drawn dashed, changed
  ones amber, ones taken out faded, inside the approved diagram they change.
- **Approved**: what a person accepted, written to `architecture/`.
- **Trace**: `@doppel` markers in generated code and `trace.json`, joining a block to its code,
  its test and its requirements.
- **Stale**: a block whose design changed after its code was generated.
- **Drift**: code without a block, a block without code, or code changed since the diagram was
  approved.
- **Baseline**: the version of the design every comparison starts from.

## Rules
- People review the architecture and the requirements. AI writes the code.
- All sample data is invented and generic. No employer or real system data, ever.
- Never claim SysML support. Say "SysML-style" unless real SysML is implemented.
- The review must work offline, with no paid service.
- How Kiro proposes, publishes and generates is in `architecture.md` (written by Doppelgeist's
  setup). Follow it; this file only says what the product is.

## Origin rule
Doppelgeist is a clean implementation. No code is copied from any other tool, employer or private.
Ideas may be borrowed and are credited in the design document as ideas only.
