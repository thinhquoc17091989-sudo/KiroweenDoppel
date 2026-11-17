# escalating-alarm

```mermaid
stateDiagram-v2
  %% id: idle
  %% req: R3
  state "Idle" as Idle
  %% id: watching
  %% req: R3
  state "Watching" as Watching
  %% id: alarm-raised
  %% req: R9
  %% status: proposed
  state "Alarm raised" as AlarmRaised
  %% id: acknowledged
  %% req: R9
  %% status: proposed
  state "Acknowledged" as Acknowledged
  [*] --> Idle
  Idle --> Watching: schedule due
  Watching --> Watching: sample again
  Watching --> Idle: all readings normal
  %% proposed
  Watching --> AlarmRaised: threshold breached
  %% proposed
  AlarmRaised --> Acknowledged: operator acknowledges
  %% proposed
  Acknowledged --> Idle: reset
  AlarmRaised --> [*]: shut down
```
