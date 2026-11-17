# three-way-triage

```mermaid
flowchart TD
  %% id: read-sensors
  %% req: R1 R3
  ReadSensors[Read all sensors]
  %% id: moisture-band
  %% req: R1 R3
  MoistureBand{Moisture band?}
  %% id: water-full-cycle
  %% req: R2
  WaterFullCycle[Run a full watering cycle]
  %% id: water-top-up
  %% req: R2
  %% status: proposed
  WaterTopUp[Run a short top-up cycle]
  %% id: do-nothing
  DoNothing[DoNothing]
  %% id: record-outcome
  %% req: R5
  RecordOutcome[Record the outcome in the log]
  start((start)) --> ReadSensors
  ReadSensors --> MoistureBand
  MoistureBand -->|below dry threshold| WaterFullCycle
  MoistureBand -.->|between thresholds| WaterTopUp
  MoistureBand -->|above wet threshold| DoNothing
  WaterFullCycle --> RecordOutcome
  WaterTopUp --> RecordOutcome
  DoNothing --> RecordOutcome
  RecordOutcome --> End((end))
```
