# skip-rank

```mermaid
flowchart TD
  %% id: check-moisture
  %% req: R1
  CheckMoisture[Check moisture]
  %% id: soil-dry
  %% req: R1
  SoilDry{Soil dry?}
  %% id: rain-decision
  %% req: R8
  %% status: proposed
  RainDecision{Rain forecast?}
  %% id: skip-and-log
  %% req: R8
  %% status: proposed
  SkipAndLog[Skip and log reason]
  %% id: run-pump
  %% req: R2
  RunPump[Run pump]
  start((start)) --> CheckMoisture
  CheckMoisture --> SoilDry
  SoilDry -->|yes| RainDecision
  SoilDry -->|no| End((end))
  RainDecision -.->|yes| SkipAndLog
  RainDecision -->|no| RunPump
  SkipAndLog --> End((end))
  RunPump --> End((end))
```
