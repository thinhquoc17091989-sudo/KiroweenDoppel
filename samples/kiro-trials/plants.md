# smart-plant-watering

Proposed for a new diagram. Nothing here is approved until a reviewer approves it in Doppel.

Requirements used in the table:

- R1: Each plant has a soil moisture sensor that reports to the hub.
- R2: The hub runs the pump based on soil moisture and the weather forecast.
- R3: The owner sees plant status and sets watering schedules from a phone app.
- R4: The owner gets an alert when the water tank is low.

```mermaid
flowchart LR
  subgraph field[Plant field]
    SoilSensor[Soil sensor]
    TankSensor[Tank level sensor]
  end
  subgraph hub[Watering hub]
    Decider[Watering decider]
    PumpCtl[Pump controller]
    Pump[Water pump]
    HubStore[(Hub store)]
    HubApi[Hub API]
  end
  subgraph owner[Owner]
    OwnerApp[/Owner phone app/]
  end
  WeatherApi[[Weather forecast API]]
  PushSvc[[Push notification service]]

  SoilSensor -->|moisture readings| Decider
  TankSensor -->|tank level| Decider
  WeatherApi -->|forecast| Decider
  Decider -->|pump commands| PumpCtl
  PumpCtl --> Pump
  Decider <-->|readings, schedules| HubStore
  HubApi <-->|schedules, status| HubStore
  OwnerApp <-->|status, schedules| HubApi
  Decider -->|low tank alert| PushSvc
  PushSvc -->|alerts| OwnerApp
```

| Element | Status | Responsibility | Requirements |
|---|---|---|---|
| SoilSensor | proposed | Measures soil moisture for one plant and reports it to the hub on a fixed interval | R1 |
| TankSensor | proposed | Measures water level in the tank and reports it to the hub | R2, R4 |
| Decider | proposed | Decides when to run the pump from moisture, schedules, tank level and forecast | R2, R4 |
| PumpCtl | proposed | Switches the pump on and off for a requested duration and reports its state | R2 |
| Pump | proposed | Moves water from the tank to the plant | R2 |
| HubStore | proposed | Stores sensor readings, schedules, pump history and alert state | R1, R3 |
| HubApi | proposed | Serves plant status to the app and accepts schedule changes from it | R3 |
| OwnerApp | proposed | Shows plant status, lets the owner edit schedules and displays alerts | R3, R4 |
| WeatherApi | proposed | External forecast source the decider reads to skip watering before rain | R2 |
| PushSvc | proposed | External push delivery of low-tank and other alerts to the phone | R4 |
