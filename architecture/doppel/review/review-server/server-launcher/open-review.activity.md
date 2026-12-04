# doppel/review/review-server/server-launcher/open-review.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: ask-state
  %% at: const req = http.get({ host, port, path: '/api/state', timeout: 10_000, agent: false }, (res) => {
  AskState[Ask the next address (ports 5173 to 5184, IPv4 then IPv6) for /api/state; a server that is there gets 10 s]
  %% id: status-ok
  %% at: if (res.statusCode !== 200 || !String(res.headers['content-type'] ?? '').includes('application/json')) return done(null);
  StatusOk{Answered 200 with JSON?}
  %% id: is-ours
  %% at: if (data?.ok === true && (!data.project || data.project === project)) return true;
  IsOurs{Does it say ok, for this project?}
  %% id: more-addresses
  %% at: for (let port = PORT; port < PORT + 12; port += 1) {
  MoreAddresses{Another address to ask?}
  %% id: not-running
  %% at: return false; // nothing listening, or not ours
  NotRunning[Treat it as not running: nothing listens, or it is not ours]
  %% id: running
  %% at: if (await doppelIsRunning()) {
  Running{Doppelgeist already running?}
  %% id: leave
  %% at: console.log(`Doppelgeist already running at ${URL_ROOT} - it will surface the proposal itself.`);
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
  AskState -->|error or no answer| MoreAddresses
  StatusOk -->|no| MoreAddresses
  StatusOk -->|yes| IsOurs
  IsOurs -->|no| MoreAddresses
  IsOurs -->|yes| Running
  MoreAddresses -->|yes| AskState
  MoreAddresses -->|no| NotRunning --> Running
  Running -->|yes| Leave --> end
  Running -->|no| HasDoppel
  HasDoppel -->|yes| HasPage
  HasDoppel -->|no| StartCli --> end
  HasPage -->|yes| StartPlain --> end
  HasPage -->|no| TellIde --> end
```
