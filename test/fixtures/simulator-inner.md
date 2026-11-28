# Simulator

```mermaid
flowchart TD
  FlightApp[Flight app]
  Comms[Comms]
  Sensing[Sensing]
  %% id: sim-handle
  SimHandle[Sim handle]
  %% id: sim-world
  SimWorld[Sim world]
  %% id: hal-devices
  HalDevices[Simulated HAL devices]
  %% id: airframe
  Airframe[Airframe physics]
  FlightApp -->|build hardware, step, pilot input| SimHandle
  SimHandle -->|step, pilot and fault settings| SimWorld
  SimWorld -->|position, attitude, motors, battery percent| SimHandle
  SimHandle -->|wrap shared world as devices| HalDevices
  HalDevices -->|time, position, speed, course| SimWorld
  SimWorld -->|NMEA GGA and RMC lines| HalDevices
  SimWorld -->|motor commands, dt| Airframe
  Airframe -->|body state| SimWorld
  SimHandle -->|hardware trait objects, ground truth| FlightApp
  HalDevices -->|encode SBUS| Comms
  HalDevices -->|NMEA parse and checksum, battery OCV| Sensing
  SimWorld -->|raw samples| Sensing
```
