---
inclusion: always
---
# Approved architecture

The approved architecture for this project is in `architecture/*.md`. Read it before you
write or change any code.

#[[folder:architecture]]

## Rules

- Element ids are the stable identity. An element carries a `%% id:` comment whenever its
  id is not simply its mermaid key, lower-cased and hyphenated.
  Refer to an element by its id in code, tests, comments and trace.json — never by its
  display name or alias, because a reviewer may rename those and the id will not change.
- Code for an element goes in `src/<element-id>.ts`; its test in `test/<element-id>.test.ts`.
- After writing or changing an element's files, record it by running the update-trace script
  (see .kiro/hooks/on-architecture-change.json for the exact command). Never hand-write a
  hash into trace.json — it must come from the script, or drift reporting becomes wrong.
- Do not write code for anything that is not in `architecture/*.md`. A proposals file is
  not approved and is not part of this architecture until a reviewer approves it.

## Architecture first, without being asked

When someone describes a new requirement, feature or change to this system, **propose the
architecture before writing any code**, even if they never mention architecture. They should
not have to ask for it: asking for a feature IS asking for the design of that feature.

1. Work out which elements the change needs: new ones, and existing ones that must change.
2. Write them into the proposals file (`proposals.md` at the project root, or whichever
   proposals file this project already uses) as PROPOSED, never straight into
   `architecture/`. Status lives in the Status column of the attributes table: a new element
   is `proposed`, and an approved element you are changing becomes `modified`. Keep each
   element's id stable.

   **The Element column of that table must be the mermaid key, exactly.** If the diagram
   says `ShortenApi[Shorten API]`, the row is `| ShortenApi | ... |` — not
   `src/shorten-api.ts`, not "Shorten API", not a file path. The table and the diagram are
   two halves of one element, joined by that key, and a row that does not match a node
   describes an element nobody drew. Say where the code goes in the responsibility text if
   it matters; the Element column is an identity, not a location.
3. **Title the proposal after the diagram it belongs to**, as the `#` heading of the file.
   That heading is not decoration: it decides which approved diagram the proposal is
   reviewed against and approved into. A change to an existing diagram repeats that
   diagram's title exactly; a new feature gets its own name, like `# link-shortener`.
   Never leave the heading as the word "proposals" — that would approve the feature into
   `architecture/proposals.md`, which is not a thing any architecture should contain.
4. Say in one or two lines what you proposed and why, then **stop and let the reviewer
   decide**. Do not generate code for a proposed element.

The reviewer approves in Doppel, which writes `architecture/*.md`, and the code is
generated from there. That is the point: a person agrees to the design before any code
exists, and nothing is built from a design nobody looked at.

Only skip this and go straight to code when the change touches no element at all — a typo,
a comment, a test tweak, a config value.


## Writing the Architecture section of a spec design

When you write `design.md` for a spec, the Architecture section is read by a person who has
to approve it, and by Doppel, which turns it into a reviewable diagram. Both need the same
thing: say what each part IS, not only what it is called.

- Draw the architecture as a **mermaid flowchart**, one node per part, with an arrow for
  every real dependency. A part nobody draws an arrow to or from is usually missing one.
- **Mark the kind of each node by its shape**, because a reader cannot tell a screen from a
  database from a third-party API by its name:
  - `Name[Thing]` a process, service or module that runs
  - `Name[(Thing)]` a datastore: database, cache, file, log
  - `Name[/Thing/]` a screen or anything a person interacts with
  - `Name[[Thing]]` a system outside this project that you do not control
  - `Name>Thing]` a queue, topic or stream that buffers between two parts
- **Put each subsystem in its own `subgraph`**, once there is more than a handful of parts.
  A reader understands "five subsystems, and this is how they talk" long before they can
  understand twenty-four boxes, and the grouping is something only the design knows — it
  cannot be worked out from the arrows afterwards. Give the subgraph a key and a name:

  ```
  subgraph ordering[Order handling]
    OrderApi[Order API]
    OrderStore[(Order store)]
  end
  ```

  Group by what the parts are FOR, not by what they are made of: "Ordering" is a subsystem,
  "Services" and "Databases" are not. Put a part in at most one subgraph, and leave it out
  of all of them rather than forcing it somewhere it does not belong. Doppel draws a frame
  per subgraph and gives each one its own band of the diagram, so a grouping that reflects
  the real system reads as rows of subsystems crossed by the flow through them.
- Give every node a **Components table row** with a one-line responsibility written as a
  verb phrase, and the requirement numbers it serves. The responsibility is shown on the
  block in the review, so "Validates and stores deck edits" is useful and "Deck logic" is not.
- Name the node in the diagram and the module in the table so they clearly match. If the
  diagram says `DeckSvc[Deck service]`, the table row should be `deck-service.js` and not
  something unrelated.

Doppel imports that section the moment the design is saved and opens it for review. Nothing
is generated from it until a person approves it, so it is worth being explicit: an element
whose kind or responsibility is vague gets approved as a vague element.
