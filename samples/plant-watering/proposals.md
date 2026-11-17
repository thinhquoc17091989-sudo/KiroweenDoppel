# plant-watering

```mermaid
flowchart TD
  MoistureSensor[MoistureSensor]
  WateringController[WateringController]
  PumpDriver[PumpDriver]
  Scheduler[Scheduler]
  MoistureReading([MoistureReading])
  RainForecast[RainForecast]
  MoistureSensor -.->|publishes| MoistureReading
  WateringController -.->|reads| MoistureReading
  WateringController -.->|commands| PumpDriver
  Scheduler -.->|triggers| WateringController
  WateringController -.->|asks about rain| RainForecast
  %% note right of WateringController: Decides when to water from moisture level and schedule.
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| MoistureSensor |  | R1 | approved |
| WateringController |  | R1 R2 | approved |
| PumpDriver |  | R2 | approved |
| Scheduler |  | R3 | approved |
| MoistureReading |  |  | approved |
| RainForecast |  | R8 | approved |
