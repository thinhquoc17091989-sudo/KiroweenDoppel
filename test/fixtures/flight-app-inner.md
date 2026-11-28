# Flight application

```mermaid
flowchart TD
  Sensors[Sensors]
  Estimation[Estimation]
  Control[Control]
  Navigation[Navigation]
  Safety[Safety]
  Comm[Communication]
  Logging[Logging]
  Hal[Hardware abstraction]
  Sim[PC simulation]
  FlightController[Flight controller]
  ModeManager[Flight mode manager]
  Scheduler[Task scheduler]
  DemoMission[Demo mission]
  IntegrationTests[/Integration tests/]

  DemoMission -->|config, build request| Sim
  Sim -->|Hardware, simulated state, telemetry bytes| DemoMission
  DemoMission -->|pilot input via sim, tick| FlightController
  FlightController -->|mode, battery percent, black box| DemoMission
  DemoMission -->|telemetry bytes| Comm
  Comm -->|parsed frames, CRC errors| DemoMission

  FlightController -->|mode inputs| ModeManager
  ModeManager -->|flight mode, refusal| FlightController
  FlightController -->|current time| Scheduler
  Scheduler -->|due tasks| FlightController

  FlightController -->|raw samples| Sensors
  Sensors -->|validated readings| FlightController
  FlightController -->|gyro, accel, GPS, baro| Estimation
  Estimation -->|attitude, position, velocity| FlightController
  FlightController -->|setpoints, estimates| Control
  Control -->|motor outputs| FlightController
  FlightController -->|position, home| Navigation
  Navigation -->|return-to-home target| FlightController
  FlightController -->|pre-arm and failsafe inputs| Safety
  Safety -->|arm refusal, failsafe decision| FlightController
  FlightController -->|RC bytes, telemetry messages| Comm
  Comm -->|RC inputs, telemetry frames| FlightController
  FlightController -->|records, events| Logging
  FlightController -->|motor output, sample reads| Hal
  Hal -->|hardware samples| FlightController

  IntegrationTests -->|tick, scenario steps| FlightController
  FlightController -->|mode, black box| IntegrationTests
  IntegrationTests -->|build, pilot input| Sim
  Sim -->|simulated state, telemetry bytes| IntegrationTests
  IntegrationTests -->|telemetry bytes| Comm
  Comm -->|parsed frames| IntegrationTests
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Sensors | Drivers for IMU (calibration, plausibility), barometer (filter), GPS (NMEA GGA/RMC, fix quality) and battery (voltage, current, remaining capacity). Hardware independent; reads HAL samples. | R3 | proposed | - |
| Estimation | Complementary-filter attitude estimate and GPS plus accelerometer position and velocity estimate. | R4 | proposed | - |
| Control | Cascaded position, altitude, attitude and rate controllers on a generic PID with anti-windup, then a quad-X motor mixer with saturation handling. | R5 | proposed | - |
| Navigation | Mission waypoints and the return-to-home planner. | R9 | proposed | - |
| Safety | Pre-arm check sequence with refusal reasons, and failsafe monitor (radio loss, low battery, geofence) that picks the failsafe action. | R7 R8 | proposed | - |
| Comm | SBUS-style RC frame decoding and mode-switch mapping, and MAVLink-style telemetry framing with CRC and a frame parser. | R10 | proposed | - |
| Logging | Black-box flight log: event and record types stored in a ring buffer. | R11 | proposed | - |
| Hal | Hardware trait definitions (timer, motors, IMU, baro, GPS, radio, battery, telemetry port) and the Hardware bundle of trait objects. | R2 | proposed | - |
| Sim | PC implementation of the HAL traits: rigid-body airframe physics, seeded random noise, simulated sensors and radio, and the world that steps them. | R1 R2 | proposed | - |
| FlightController | Owns the hardware and every driver, estimator, controller and safety part; each tick reads sensors, estimates state, runs the control cascade to the motors, checks failsafes and arming, sends telemetry and logs. Also holds app/mod.rs and the crate root lib.rs, which only declare modules. | R1 R6 R13 | proposed | src/app/flight_controller.rs, src/app/mod.rs, src/lib.rs |
| ModeManager | State machine over the flight modes (disarmed, arming, stabilise, altitude hold, position hold, return to home, landing, failsafe) driven by pilot switch, arming and failsafe inputs. | R6 | proposed | src/app/flight_mode.rs |
| Scheduler | Fixed-rate task table that reports which tasks are due at a given time. | R13 | proposed | src/app/scheduler.rs |
| DemoMission | The flight_sim binary: builds the simulator and controller, scripts a pilot mission from arming to landing and prints status and a final summary. Also holds the Cargo manifest and lockfile. | R1 | proposed | src/app/main.rs, Cargo.toml, Cargo.lock |
| IntegrationTests | Scenario tests (failsafe, flight modes, telemetry link) running the controller against the simulator through a shared Bench helper. | R1 R6 R8 R10 | proposed | tests/** |
