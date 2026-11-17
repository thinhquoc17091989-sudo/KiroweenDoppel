# retry-with-self-call

```mermaid
sequenceDiagram
  participant WateringController as WateringController
  participant PumpDriver as PumpDriver
  participant EventLog as EventLog
  %% id: run
  %% req: R2
  WateringController ->> PumpDriver: run for 30 seconds
  %% id: self-check
  %% req: R4
  PumpDriver ->> PumpDriver: check the current draw
  %% id: no-ack
  %% req: R4
  %% status: proposed
  PumpDriver -->> WateringController: no acknowledgement
  %% id: retry-decision
  %% req: R4
  %% status: proposed
  WateringController -->> WateringController: back off and retry once
  %% id: give-up
  %% req: R9
  WateringController ->> EventLog: record a failed run
```
