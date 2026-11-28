# Estimation

```mermaid
flowchart TD
  FlightApp[Flight app]
  %% detail: drone-flight/estimation/attitude-estimator.activity
  AttitudeEstimator[Attitude estimator]
  PositionEstimator[Position estimator]
  FlightApp -->|gyro, accel, yaw reference, dt| AttitudeEstimator
  AttitudeEstimator -->|roll, pitch, yaw| FlightApp
  FlightApp -->|body accel, attitude, GPS fix, baro altitude| PositionEstimator
  PositionEstimator -->|position, velocity, validity, geo origin| FlightApp
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| FlightApp | Owns the flight controller loop: runs the scheduler, the flight-mode state machine, wires drivers, estimators, controllers, safety and comms together each cycle, records events in the black-box ring log, and provides the flight_sim binary that drives it against the simulator. Library root lib.rs and the app, logging modules declare the crate | R3 R4 R7 R8 | approved | - |
| AttitudeEstimator | Fuses gyro and accelerometer into roll, pitch and yaw, initialising from gravity and using a yaw reference when given; also declares the estimation module | R2 | approved | src/estimation/mod.rs, src/estimation/attitude/ |
| PositionEstimator | Predicts position and velocity from body acceleration and attitude, corrects with GPS (local north/east from a geo origin) and barometer altitude, and reports horizontal and vertical validity | R2 | approved | src/estimation/position/ |
