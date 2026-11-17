# Design Document: Reading Room

A trimmed stand-in for a Kiro spec's `design.md`, holding the shapes that matter to the
importer rather than a whole design: a Mermaid flowchart with a data store and an edge
label, and a Components table whose module names are written differently from the
flowchart's node keys. Requirements appear both as a list and as a span.

## Overview

Prose before the architecture section, which the importer must ignore.

## Architecture

```mermaid
flowchart TD
  UI[Reader views: Shelf, Reading, Notes] --> Shelf[Shelf service]
  UI --> Reader[Reading session engine]
  Reader --> Notes[Note taker]
  Reader -->|on finish| Stats[Reading stats]
  Shelf --> Store[Store: in-memory state and persistence]
  Notes --> Store
  Stats --> Store
  Store --> LS[(localStorage key rr.store.v1)]
  Export[Export and import] --> Store
  Export --> File[(JSON Export_File)]
```

The pure modules take their inputs as arguments and return values.

## Components and Interfaces

| Module | Responsibility | Main functions | Requirements |
|---|---|---|---|
| `shelf-service.js` | Create, rename and delete shelves | `createShelf`, `renameShelf` | 2.1 to 2.4 |
| `note-taker.js` | Capture and edit notes on a passage | `addNote`, `editNote` | 3.1, 3.2 |
| `reading-stats.js` | Pages read, streaks and averages | `pagesRead`, `streak` | 5.1, 5.2 |
| `store.js` | In-memory state and persistence | `load`, `save` | 6.1 to 6.3, 6.9 |
| `search.js` | Full text search across notes | `search(query)` | 4.1 |

## Data Models

Sections after the table, which the importer must also ignore.
