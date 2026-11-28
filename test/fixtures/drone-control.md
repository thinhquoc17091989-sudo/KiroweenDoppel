# Control

```mermaid
flowchart TD
  FlightApp[Flight app]
  PositionController[Position controller]
  AltitudeController[Altitude controller]
  AttitudeController[Attitude controller]
  RateController[Rate controller]
  Mixer[Motor mixer]
  Pid[PID]

  FlightApp -->|position target, position, velocity, yaw| PositionController
  PositionController -->|velocity or tilt setpoint| FlightApp
  FlightApp -->|altitude target, altitude, climb rate, tilt| AltitudeController
  AltitudeController -->|throttle| FlightApp
  FlightApp -->|target and current attitude| AttitudeController
  AttitudeController -->|body rate setpoint| FlightApp
  FlightApp -->|rate setpoint, gyro, dt| RateController
  RateController -->|torque command| FlightApp
  FlightApp -->|throttle and torque command| Mixer
  Mixer -->|motor outputs| FlightApp
  PositionController -->|velocity error, dt| Pid
  Pid -->|correction| PositionController
  AltitudeController -->|climb rate error, dt| Pid
  Pid -->|correction| AltitudeController
  RateController -->|rate error, dt| Pid
  Pid -->|correction| RateController
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| FlightApp | Owns the flight controller loop: runs the scheduler, the flight-mode state machine, wires drivers, estimators, controllers, safety and comms together each cycle, records events in the black-box ring log, and provides the flight_sim binary that drives it against the simulator. Library root lib.rs and the app, logging modules declare the crate | R3 R4 R7 R8 | modified | - |
| PositionController | Turns a north/east position or velocity target into a horizontal setpoint using velocity PIDs, rotated by yaw | R3 | proposed | src/control/position/ |
| AltitudeController | Turns an altitude or climb-rate target into a throttle with a climb-rate PID, compensating for tilt | R3 | proposed | src/control/altitude/ |
| AttitudeController | Turns a target attitude into body rate setpoints, limiting the tilt angle | R3 | proposed | src/control/attitude/ |
| RateController | Runs one PID per axis (roll, pitch, yaw) from rate setpoints and gyro to torque commands | R3 | proposed | src/control/rate/ |
| Mixer | Combines throttle and torque commands into the four motor outputs | R3 | proposed | src/control/mixer/ |
| Pid | Generic PID with integral limit, derivative low-pass and reset; used by the position, altitude and rate controllers. Its module also declares the control modules | R3 | proposed | src/control/mod.rs, src/control/pid/ |
