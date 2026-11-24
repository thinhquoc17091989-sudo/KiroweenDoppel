# watering-controller

```mermaid
stateDiagram-v2
  %% id: idle
  state "Idle" as Idle
  %% id: watering
  state "Watering" as Watering
  %% id: skipped
  %% req: R8
  %% status: proposed
  state "Skipped" as Skipped
  [*] --> Idle
  Idle --> Watering: moisture low
  Watering --> Idle: moisture ok
  %% proposed
  Idle --> Skipped: rain forecast
  Skipped --> Idle: window passed
  Watering --> [*]
```
