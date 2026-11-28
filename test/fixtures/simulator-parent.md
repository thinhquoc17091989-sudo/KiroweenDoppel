# quadflight

```mermaid
flowchart LR
  FlightApp[Flight app]
  %% detail: quadflight/simulator
  Simulator[Simulator]
  Sensing[Sensing]
  Comms[Comms]
  FlightApp -->|build hardware, step, pilot input| Simulator
  Simulator -->|hardware trait objects, ground truth| FlightApp
  Simulator -->|NMEA parse and checksum, battery OCV| Sensing
  Simulator -->|encode SBUS| Comms
```
