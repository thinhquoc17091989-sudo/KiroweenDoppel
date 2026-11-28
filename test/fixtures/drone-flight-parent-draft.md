# drone-flight

```mermaid
flowchart TD
  %% detail: drone-flight/flight-app
  FlightApp[Flight app]
  %% detail: drone-flight/sensors
  Sensors[Sensors]
  %% detail: drone-flight/estimation
  Estimation[Estimation]
  %% detail: drone-flight/control
  Control[Control]
  %% detail: drone-flight/safety
  Safety[Safety and navigation]
  %% detail: drone-flight/comms
  Comms[Comms]
  %% detail: drone-flight/hal
  Hal[Hardware abstraction]
  %% detail: drone-flight/sim
  Sim[Simulator]
  %% detail: drone-flight/foundation
  %% shared: read by every block for tuning values (Config) and for vectors, attitude types, filters and constants (math); fixed at start-up, never written at run time
  Foundation[Config and math]
  FlightApp -->|raw samples| Sensors
  Sensors -->|validated IMU, baro, GPS, battery readings| FlightApp
  FlightApp -->|IMU, baro, GPS readings| Estimation
  Estimation -->|attitude, position, velocity| FlightApp
  FlightApp -->|setpoints, estimates| Control
  Control -->|motor commands| FlightApp
  FlightApp -->|arming and failsafe inputs, home position| Safety
  Safety -->|arm refusals, failsafe decisions, return-to-home path| FlightApp
  FlightApp -->|radio bytes, telemetry messages| Comms
  Comms -->|pilot inputs, mode switch, telemetry frames| FlightApp
  FlightApp -->|read samples, write motor outputs| Hal
  Hal -->|hardware samples| FlightApp
  Sim -->|implements HAL traits| Hal
  FlightApp -->|pilot input, time step| Sim
  Sim -->|Hardware bundle| FlightApp
  Sim -->|encode SBUS frames| Comms
  Sim -->|NMEA parse and checksum, battery voltage curve| Sensors
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| FlightApp | Owns the flight controller loop: runs the scheduler, the flight-mode state machine, wires drivers, estimators, controllers, safety and comms together each cycle, records events in the black-box ring log, and provides the flight_sim binary that drives it against the simulator. Library root lib.rs and the app, logging modules declare the crate | R3 R4 R7 R8 | modified | src/lib.rs, src/app/, src/logging/, tests/flight_modes.rs, tests/common/ |
| Sensors | Hardware-independent drivers for IMU (calibration, plausibility), barometer (filter), GPS (NMEA parsing, fix quality) and battery monitor | R1 | modified | src/sensors/ |
| Estimation | Estimates attitude and position/velocity from sensor readings | R2 | approved | src/estimation/ |
| Control | Cascaded position, altitude, attitude and rate controllers on a shared PID, plus the motor mixer | R3 | modified | src/control/ |
| Safety | Pre-arm checks, failsafe monitor and geofence, waypoint list and return-to-home planner | R5 | modified | src/safety/, src/navigation/, tests/failsafe_scenarios.rs |
| Comms | SBUS radio decoder with mode switch, and telemetry encoder, frame parser and CRC | R6 | modified | src/comm/, tests/telemetry_link.rs |
| Hal | Traits for timer, motors, IMU, baro, GPS, radio, battery and telemetry port, and the Hardware bundle of trait objects | R8 | modified | src/hal/ |
| Sim | PC implementation of the HAL traits: rigid-body physics, simulated sensors, world, and random numbers | R8 | modified | src/sim/ |
| Foundation | Configuration structs and defaults for every block, and shared maths (Vec3, Attitude, low-pass filter, constants). Used by every block | R9 | modified | src/config/, src/math.rs |

| Requirement | Statement |
|---|---|
| R1 | Read IMU, barometer, GPS and battery through hardware-independent drivers with plausibility checks and calibration. |
| R2 | Estimate attitude, position and velocity from sensor data. |
| R3 | Control the vehicle in cascaded loops (position, altitude, attitude, rate, PID) and mix the result into motor outputs. |
| R4 | Switch flight modes from the pilot's radio switch and from failsafe actions. |
| R5 | Refuse arming until pre-arm checks pass, and run failsafes (signal loss, low battery, geofence) including return-to-home along planned waypoints. |
| R6 | Decode the SBUS radio link and exchange CRC-protected telemetry frames. |
| R7 | Record flight events in a black-box ring log. |
| R8 | Run the whole controller on a PC against a simulated airframe, sensors and world, at the scheduler's rates. |
| R9 | Take all tuning values from one configuration. |
