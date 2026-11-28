# quadflight

```mermaid
flowchart TD
  %% detail: quadflight/flight-app
  FlightApp[Flight application]
  %% detail: quadflight/sensors
  Sensors[Sensors]
  %% detail: quadflight/estimation
  Estimation[Estimation]
  %% detail: quadflight/control
  Control[Control]
  Navigation[Navigation]
  Safety[Safety]
  Comm[Communication]
  Logging[Logging]
  Hal[Hardware abstraction]
  Sim[PC simulation]
  %% shared: read by every block for tuning parameters (Config), constants and vector, attitude and filter maths; written only at start-up when the application builds the Config
  Foundation[Config and maths]
  FlightApp -.->|raw samples| Sensors
  Sensors -.->|validated IMU, baro, GPS, battery readings| FlightApp
  FlightApp -.->|readings| Estimation
  Estimation -.->|attitude, position, velocity| FlightApp
  FlightApp -.->|setpoints, estimates| Control
  Control -.->|motor commands| FlightApp
  FlightApp -.->|position, home| Navigation
  Navigation -.->|return-to-home target, waypoints| FlightApp
  FlightApp -.->|pre-arm and failsafe inputs| Safety
  Safety -.->|arm refusal, failsafe decision| FlightApp
  FlightApp -.->|RC bytes, telemetry messages| Comm
  Comm -.->|RC inputs, encoded telemetry frames| FlightApp
  FlightApp -.->|log records, events| Logging
  FlightApp -.->|motor output, sample reads| Hal
  Hal -.->|hardware samples| FlightApp
  FlightApp -.->|pilot input, step| Sim
  Sim -.->|Hardware trait objects, simulated state| FlightApp
  Sim -.->|implements traits| Hal
  Sim -.->|SBUS frames| Comm
  Sim -.->|NMEA parsing, battery curve| Sensors
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| FlightApp | Builds the flight controller and runs its loop: pulls samples through the HAL, drives sensors, estimation, control, safety, navigation, comms and logging each tick, and runs the flight mode state machine (disarmed to failsafe) and the task scheduler. Holds the flight_sim binary and the integration tests (failsafe, flight modes, telemetry link). Also holds the crate root lib.rs, which only declares modules. | R1 R6 R13 | proposed | src/app/**, src/lib.rs, Cargo.toml, Cargo.lock, tests/** |
| Sensors | Drivers for IMU (calibration, plausibility), barometer (filter), GPS (NMEA GGA/RMC, fix quality) and battery (voltage, current, remaining capacity). Hardware independent; reads HAL samples. | R3 | proposed | src/sensors/** |
| Estimation | Complementary-filter attitude estimate and GPS plus accelerometer position and velocity estimate. | R4 | proposed | src/estimation/** |
| Control | Cascaded position, altitude, attitude and rate controllers on a generic PID with anti-windup, then a quad-X motor mixer with saturation handling. | R5 | proposed | src/control/** |
| Navigation | Mission waypoints and the return-to-home planner. | R9 | proposed | src/navigation/** |
| Safety | Pre-arm check sequence with refusal reasons, and failsafe monitor (radio loss, low battery, geofence) that picks the failsafe action. | R7 R8 | proposed | src/safety/** |
| Comm | SBUS-style RC frame decoding and mode-switch mapping, and MAVLink-style telemetry framing with CRC and a frame parser. | R10 | proposed | src/comm/** |
| Logging | Black-box flight log: event and record types stored in a ring buffer. | R11 | proposed | src/logging/** |
| Hal | Hardware trait definitions (timer, motors, IMU, baro, GPS, radio, battery, telemetry port) and the Hardware bundle of trait objects. | R2 | proposed | src/hal/** |
| Sim | PC implementation of the HAL traits: rigid-body airframe physics, seeded random noise, simulated sensors and radio, and the world that steps them. | R1 R2 | proposed | src/sim/** |
| Foundation | Tunable configuration for every module, and shared maths (Vec3, Attitude, wrap, clamp, low-pass, constants). Used throughout, so drawn without links. | R12 | proposed | src/config/**, src/math.rs |

| Requirement | Statement |
|---|---|
| R1 | Run a quadcopter flight controller on a PC against a simulated airframe and sensors (binary flight_sim). |
| R2 | Access hardware only through HAL traits (timer, motors, IMU, barometer, GPS, radio, battery, telemetry port), so everything else is hardware independent. |
| R3 | Read and validate sensors: IMU calibration and plausibility, filtered barometer altitude, NMEA GGA/RMC GPS with fix quality, battery voltage, current and remaining capacity. |
| R4 | Estimate attitude (complementary filter) and position and velocity (GPS plus accelerometer). |
| R5 | Control flight with cascaded position, altitude, attitude and rate loops on a PID with anti-windup, and a quad-X mixer with saturation handling. |
| R6 | Manage flight modes as a state machine: disarmed, arming, stabilise, altitude hold, position hold, return to home, landing, failsafe. |
| R7 | Refuse arming with a reason unless the pre-arm checks pass. |
| R8 | Decide a failsafe action on radio loss, low battery or geofence breach. |
| R9 | Plan mission waypoints and a return-to-home route. |
| R10 | Decode SBUS-style RC frames and send and parse checksummed MAVLink-style telemetry frames. |
| R11 | Record a black-box flight log in a ring buffer. |
| R12 | Keep all tunable parameters in one configuration. |
| R13 | Schedule the flight tasks at fixed rates. |
