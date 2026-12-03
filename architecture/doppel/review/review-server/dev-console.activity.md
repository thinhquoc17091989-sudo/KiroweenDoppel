# doppel/review/review-server/dev-console.activity

```mermaid
flowchart TD
  %% id: start
  start((start))
  %% id: has-task
  %% at: if (!task) { $('status').textContent = 'type a task description first'; return; }
  HasTask{A task typed?}
  %% id: disable
  %% at: runBtn.disabled = true;
  Disable[Disable the run button and say it is running]
  %% id: post
  %% at: const r = await fetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task, model }) });
  Post[Send the task and model to the server]
  %% id: answered-ok
  %% at: if (!data.ok) { $('status').textContent = 'error: ' + data.error; return; }
  AnsweredOk{Did the server say ok?}
  %% id: show-output
  %% at: $('kiroOutput').textContent = (data.kiro?.output || '(no output)') +
  ShowOutput[Show Kiro's output and which trace entries were synced]
  %% id: redraw
  %% at: renderPanels(data.state);
  Redraw[Redraw the architecture, proposals and trace panels]
  %% id: kiro-ok
  %% at: $('status').textContent = data.kiro?.ok ? 'done — see the Proposals diagram for what changed' : 'Kiro exited with an error — see output above';
  KiroOk{Did Kiro exit cleanly?}
  %% id: failed
  %% at: $('status').textContent = 'request failed: ' + String(err);
  Failed[Say the request failed]
  %% id: enable
  %% at: runBtn.disabled = false;
  Enable[Enable the button again]
  %% id: end
  end((end))
  start --> HasTask
  HasTask -->|no| end
  HasTask -->|yes| Disable --> Post --> AnsweredOk
  Post -->|throws| Failed --> Enable
  AnsweredOk -->|no| Enable
  AnsweredOk -->|yes| ShowOutput --> Redraw --> KiroOk --> Enable
  Enable --> end
```