# skip-watering-decision

```mermaid
flowchart TD
  %% id: check-moisture
  %% req: R1
  CheckMoisture[Check moisture]
  %% id: rain-decision
  %% req: R8
  %% status: proposed
  RainDecision{Rain forecast?}
  %% id: skip-watering
  %% req: R8
  %% status: proposed
  SkipWatering[Skip and log reason]
  %% id: run-pump
  %% req: R2
  RunPump[Run pump]
  start((start)) --> CheckMoisture
  CheckMoisture -.-> RainDecision
  RainDecision -.->|yes| SkipWatering
  RainDecision -->|no| RunPump
  SkipWatering --> End((end))
  RunPump --> End((end))
```
