# retry-loop

```mermaid
flowchart TD
  %% id: send-command
  %% req: R4
  SendCommand[Send command to pump]
  %% id: acknowledged
  %% req: R4
  Acknowledged{Acknowledged?}
  %% id: wait-backoff
  %% req: R4
  WaitBackoff[Wait with backoff]
  %% id: attempts-left
  AttemptsLeft{Attempts left?}
  %% id: raise-alarm
  %% req: R9
  %% status: proposed
  RaiseAlarm[Raise alarm]
  start((start)) --> SendCommand
  SendCommand --> Acknowledged
  Acknowledged -->|yes| End((end))
  Acknowledged -->|no| AttemptsLeft
  AttemptsLeft -->|yes| WaitBackoff
  AttemptsLeft -->|no| RaiseAlarm
  WaitBackoff -->|retry| SendCommand
  RaiseAlarm --> End((end))
```
