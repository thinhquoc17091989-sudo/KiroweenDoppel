# merge-and-rejoin

```mermaid
flowchart TD
  %% id: open-valve
  %% req: R2
  OpenValve[Open the valve]
  %% id: flow-detected
  %% req: R2
  %% status: modified
  FlowDetected{Flow detected?}
  %% id: close-valve
  %% req: R2
  CloseValve[Close the valve]
  %% id: log-dry-run
  %% req: R9
  %% status: proposed
  LogDryRun[Log a dry run]
  %% id: pump-for-duration
  %% req: R2
  PumpForDuration[Pump for the set duration]
  start((start)) --> OpenValve
  OpenValve --> FlowDetected
  FlowDetected -->|yes| PumpForDuration
  FlowDetected -.->|no| LogDryRun
  PumpForDuration --> CloseValve
  LogDryRun --> CloseValve
  CloseValve --> End((end))
```
