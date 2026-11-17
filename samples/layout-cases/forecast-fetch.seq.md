# forecast-fetch

```mermaid
sequenceDiagram
  participant Scheduler as Scheduler
  participant WateringController as WateringController
  participant ForecastCache as ForecastCache
  participant WeatherForecast as WeatherForecast
  participant PumpDriver as PumpDriver
  %% id: tick
  %% req: R3
  Scheduler ->> WateringController: tick
  %% id: cache-lookup
  %% req: R8
  WateringController ->> ForecastCache: forecast for the next twelve hours
  %% id: cache-miss
  %% req: R8
  ForecastCache ->> WateringController: miss
  %% id: fetch-forecast
  %% req: R8
  %% status: proposed
  WateringController -->> WeatherForecast: GET /forecast?lat&lon&hours=12
  %% id: forecast-reply
  %% req: R8
  %% status: proposed
  WeatherForecast -->> WateringController: rain probability 0.8 within twelve hours
  %% id: store-forecast
  %% req: R8
  WateringController ->> ForecastCache: store until the next scheduled tick
  %% id: skip-run
  %% req: R2 R8
  WateringController ->> PumpDriver: skip this run
```
