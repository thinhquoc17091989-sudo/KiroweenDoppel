# Flight app

```mermaid
flowchart TD
  Sensors[Sensors]
  Estimation[Estimation]
  Control[Control]
  Safety[Safety and navigation]
  Comms[Comms]
  Hal[Hardware abstraction]
  Sim[Simulator]
  FlightController[Flight controller]
  Scheduler[Scheduler]
  ModeManager[Flight mode manager]
  BlackBox[Black box]
  SimHarness[Simulator harness]

  SimHarness -->|config, hardware bundle, tick| FlightController
  FlightController -->|mode, state, motors, log counts| SimHarness
  SimHarness -->|build, step, pilot input| Sim
  Sim -->|hardware bundle, true state, telemetry bytes| SimHarness
  SimHarness -->|telemetry bytes| Comms
  Comms -->|parsed frames, CRC errors| SimHarness
  FlightController -->|poll with time| Scheduler
  Scheduler -->|due tasks| FlightController
  FlightController -->|mode inputs, failsafe action, mode switch| ModeManager
  ModeManager -->|current mode, transitions| FlightController
  FlightController -->|log records, events| BlackBox
  FlightController -->|raw samples| Sensors
  Sensors -->|validated readings| FlightController
  FlightController -->|gyro, accel, GPS, baro| Estimation
  Estimation -->|attitude, position, velocity| FlightController
  FlightController -->|setpoints, estimates| Control
  Control -->|motor commands| FlightController
  FlightController -->|pre-arm and failsafe inputs, home| Safety
  Safety -->|arm refusals, failsafe decision, return path| FlightController
  FlightController -->|radio bytes, telemetry messages| Comms
  Comms -->|rc inputs, mode switch, frames| FlightController
  FlightController -->|read samples, write motors| Hal
  Hal -->|hardware samples| FlightController
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Sensors | Hardware-independent drivers for IMU (calibration, plausibility), barometer (filter), GPS (NMEA parsing, fix quality) and battery monitor | R1 | approved | - |
| Estimation | Estimates attitude and position/velocity from sensor readings | R2 | approved | - |
| Control | Cascaded position, altitude, attitude and rate controllers on a shared PID, plus the motor mixer | R3 | approved | - |
| Safety | Pre-arm checks, failsafe monitor and geofence, waypoint list and return-to-home planner | R5 | approved | - |
| Comms | SBUS radio decoder with mode switch, and telemetry encoder, frame parser and CRC | R6 | approved | - |
| Hal | Traits for timer, motors, IMU, baro, GPS, radio, battery and telemetry port, and the Hardware bundle of trait objects | R8 | approved | - |
| Sim | PC implementation of the HAL traits: rigid-body physics, simulated sensors, world, and random numbers | R8 | approved | - |
| FlightController | Builds the drivers, estimators, controllers and safety from the config, then on each tick runs the tasks the scheduler says are due and drives the motors for the current mode; also declares the crate modules | R3 R4 R5 R8 | proposed | src/lib.rs, src/app/mod.rs, src/app/flight_controller.rs |
| Scheduler | Decides which fixed-rate tasks (radio, GPS, baro, battery, fast and outer loop, safety, telemetry, log) are due and counts runs and overruns | R8 | proposed | src/app/scheduler.rs |
| ModeManager | Holds the flight-mode state machine and decides mode changes from pilot switch, arming and failsafe actions | R4 | proposed | src/app/flight_mode.rs |
| BlackBox | Keeps the latest log records and events in fixed-size ring buffers and exports them as CSV | R7 | proposed | src/logging/ |
| SimHarness | Runs the controller against the simulator: the flight_sim demo mission and the integration-test bench | R8 | proposed | src/app/main.rs, tests/flight_modes.rs, tests/common/ |
