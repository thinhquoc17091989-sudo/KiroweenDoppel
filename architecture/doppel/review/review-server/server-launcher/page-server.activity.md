# doppel/review/review-server/server-launcher/page-server.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: more-ports
  %% at: for (let attempt = 0; attempt < tries; attempt++) {
  MorePorts{Another port to try?}
  %% id: mount-api
  %% at: plugin.configureServer(shim);
  MountApi[Give a new http server the API routes through the shim]
  %% id: listen
  %% at: httpServer.listen(tryPort, '127.0.0.1', () => done(true));
  Listen[Listen on 127.0.0.1 at the port]
  %% id: in-use
  %% at: httpServer.once('error', (err) => done(err.code === 'EADDRINUSE' ? false : Promise.reject(err)));
  InUse{Port taken?}
  %% id: next-port
  %% at: httpServer.close();
  NextPort[Close it and try the next port]
  %% id: no-port
  %% at: throw new Error(`No free port between ${port} and ${port + tries - 1}.`);
  NoPort[Fail: no free port]
  %% id: serving
  %% at: url: `http://127.0.0.1:${tryPort}/`,
  Serving[Return the address and a close function]
  %% id: request
  %% at: httpServer.on('request', (req, res) => run(req, res, () => serveStatic(distDir, req, res)));
  Request[A request arrives: run the API's handlers in order]
  %% id: prefix
  %% at: if (layer.prefix && url !== layer.prefix && !url.startsWith(`${layer.prefix}/`)) return next();
  PrefixMatch{Handler mounted under another prefix?}
  %% id: handled
  %% at: if (!layer) return done();
  Handled{Any handler left?}
  %% id: on-disk
  %% at: let file = inside && existsSync(wanted) && statSync(wanted).isFile() ? wanted : null;
  OnDisk{Path inside dist/ and a file?}
  %% id: fallback
  %% at: if (!file) file = join(distDir, 'index.html');
  Fallback[Fall back to index.html]
  %% id: built
  %% at: if (!existsSync(file)) {
  Built{Page built?}
  %% id: not-built
  %% at: res.end('Doppelgeist was not built. Run `npm run build` in the Doppelgeist package, then start it again.');
  NotBuilt[Answer 500: not built]
  %% id: send-file
  %% at: res.end(readFileSync(file));
  SendFile[Answer 200 with the file and its type]
  %% id: end
  end((end))
  start --> MorePorts
  MorePorts -->|no| NoPort --> end
  MorePorts -->|yes| MountApi --> Listen --> InUse
  InUse -->|yes| NextPort --> MorePorts
  InUse -->|no| Serving --> Request
  Request --> Handled
  Handled -->|a handler| PrefixMatch
  PrefixMatch -->|yes, skip| Handled
  PrefixMatch -->|no, it answers| end
  Handled -->|none left| OnDisk
  OnDisk -->|no| Fallback --> Built
  OnDisk -->|yes| Built
  Built -->|no| NotBuilt --> end
  Built -->|yes| SendFile --> end
```