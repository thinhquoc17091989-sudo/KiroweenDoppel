# doppel/review/review-server/server-launcher/open-review.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: ask-state
  %% at: const res = await fetch(`${URL_ROOT}api/state`, { signal: AbortSignal.timeout(1500) });
  AskState[Ask the port for /api/state, waiting at most 1.5 s]
  %% id: status-ok
  %% at: if (!res.ok) return false;
  StatusOk{Answered with a success status?}
  %% id: is-json
  %% at: if (!ct.includes('application/json')) return false;
  IsJson{Answered with JSON?}
  %% id: is-ours
  %% at: return data?.ok === true;
  IsOurs{Does the answer say ok?}
  %% id: not-running
  %% at: return false; // nothing listening, or not ours
  NotRunning[Treat it as not running: nothing listens, or it is not ours]
  %% id: running
  %% at: if (await doppelIsRunning()) {
  Running{Doppelgeist already running?}
  %% id: leave
  %% at: console.log(`Doppelgeist already running at ${URL_ROOT} — it will surface the proposal itself.`);
  Leave[Do nothing: the running server shows the proposal]
  %% id: has-cli
  %% at: } else if (!existsSync(resolve(PACKAGE_DIR, 'bin/doppel.mjs'))) {
  HasDoppel{bin/doppel.mjs missing, as in the installed extension?}
  %% id: has-page
  %% at: if (existsSync(resolve(PACKAGE_DIR, 'dist/index.html'))) {
  HasPage{Built page present?}
  %% id: start-plain
  %% at: const child = spawn(process.execPath, [resolve(PACKAGE_DIR, 'bin/review-server.mjs'), process.cwd()], {
  StartPlain[Start the plain server detached, and return at once]
  %% id: tell-ide
  %% at: console.log('Doppelgeist is not running here. Open it from the IDE: Doppelgeist: Open architecture review.');
  TellIde[Say to open it from the IDE]
  %% id: start-cli
  %% at: const child = spawn(process.execPath, [resolve(PACKAGE_DIR, 'bin/doppel.mjs'), '--port', String(PORT)], {
  StartCli[Start doppel.mjs detached in the project, and return at once]
  %% id: end
  end((end))
  start --> AskState --> StatusOk
  AskState -->|throws| NotRunning
  StatusOk -->|no| NotRunning
  StatusOk -->|yes| IsJson
  IsJson -->|no| NotRunning
  IsJson -->|yes| IsOurs
  IsOurs -->|no| NotRunning
  IsOurs -->|yes| Running
  NotRunning --> Running
  Running -->|yes| Leave --> end
  Running -->|no| HasDoppel
  HasDoppel -->|yes| HasPage
  HasDoppel -->|no| StartCli --> end
  HasPage -->|yes| StartPlain --> end
  HasPage -->|no| TellIde --> end
```