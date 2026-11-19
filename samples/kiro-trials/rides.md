# ride-hailing

New feature. Proposed for review, not approved. No code exists for these elements yet.

## Requirements

- R1 Rider requests a ride from a pickup point to a destination.
- R2 Rider sees the assigned driver approach on a map.
- R3 Driver accepts a trip and navigates to the rider, then to the destination.
- R4 System matches the nearest available driver to a requested trip.
- R5 Fare comes from route distance and time, multiplied by a surge factor when requests outnumber available drivers.
- R6 Rider is charged when a trip completes.
- R7 Drivers are paid out weekly.
- R8 Rider and driver each rate the other after a trip.
- R9 Support staff review trips.
- R10 Support staff refund a fare.

## Architecture

```mermaid
flowchart LR
  RiderApp[/Rider app/]
  DriverApp[/Driver app/]

  subgraph booking[Trip booking]
    TripApi[Trip API]
    Matcher[Driver matcher]
    LocationService[Location service]
    DriverLocations[(Driver locations)]
    TripStore[(Trip store)]
    TripEvents>Trip events]
    RealtimeGateway[Realtime gateway]
  end

  subgraph money[Pricing and payments]
    FareService[Fare service]
    SurgePricing[Surge pricing]
    PaymentService[Payment service]
    PaymentStore[(Payment ledger)]
    PayoutJob[Weekly payout job]
  end

  subgraph trust[Ratings and support]
    RatingService[Rating service]
    StaffConsole[/Support console/]
  end

  PaymentProvider[[Payment provider]]
  MapProvider[[Map and routing provider]]

  RiderApp -->|"request ride"| TripApi
  RiderApp -->|"map and route"| MapProvider
  RealtimeGateway -->|"driver position, trip status"| RiderApp
  DriverApp -->|"accept, start, complete"| TripApi
  DriverApp -->|"GPS pings"| LocationService
  DriverApp -->|"navigation"| MapProvider
  RealtimeGateway -->|"trip status"| DriverApp

  TripApi -->|"quote fare"| FareService
  TripApi -->|"find driver"| Matcher
  TripApi -->|"save trip"| TripStore
  TripApi -->|"publish trip event"| TripEvents

  Matcher -->|"nearby drivers"| LocationService
  Matcher -->|"ETA"| MapProvider

  LocationService -->|"save position"| DriverLocations
  LocationService -->|"driver position"| RealtimeGateway

  TripEvents -->|"trip completed: charge"| PaymentService
  TripEvents -->|"trip updates"| RealtimeGateway
  TripEvents -->|"trip completed: rate"| RatingService

  FareService -->|"surge factor"| SurgePricing
  FareService -->|"route distance"| MapProvider
  SurgePricing -->|"available drivers"| LocationService
  SurgePricing -->|"open requests"| TripStore

  RatingService -->|"save rating"| TripStore

  PaymentService -->|"charge, refund, transfer"| PaymentProvider
  PaymentService -->|"ledger entries"| PaymentStore
  PayoutJob -->|"weekly payout run"| PaymentService
  PayoutJob -->|"read driver earnings"| PaymentStore

  StaffConsole -->|"review trips"| TripApi
  StaffConsole -->|"refund fare"| PaymentService
```

## Components

| Element | Kind | Responsibility | Requirements | Status |
|---|---|---|---|---|
| RiderApp | Screen | Lets a rider request a ride, see the fare, and follow the driver on a map | R1, R2 | proposed |
| DriverApp | Screen | Lets a driver accept trips, see the route, and navigate | R3, R8 | proposed |
| StaffConsole | Screen | Lets support staff look up trips and issue refunds | R9, R10 | proposed |
| TripApi | Process | Creates trips and moves each one through requested, accepted, started, and completed | R1, R3, R9 | proposed |
| Matcher | Process | Picks the nearest available driver for a requested trip | R4 | proposed |
| LocationService | Process | Records driver GPS pings and answers nearby-driver queries | R2, R4, R5 | proposed |
| DriverLocations | Datastore | Holds the latest position of each online driver | R2, R4 | proposed |
| TripStore | Datastore | Holds trips and their ratings | R1, R8, R9 | proposed |
| TripEvents | Queue | Carries trip lifecycle events to downstream services | R2, R6, R8 | proposed |
| RealtimeGateway | Process | Pushes driver position and trip status to open rider and driver apps | R2, R3 | proposed |
| FareService | Process | Quotes and finalizes a fare from route distance, trip time, and the surge factor | R5 | proposed |
| SurgePricing | Process | Computes the surge factor for an area from open requests and available drivers | R5 | proposed |
| PaymentService | Process | Charges riders, issues refunds, and records every money movement in the ledger | R6, R7, R10 | proposed |
| PaymentStore | Datastore | Holds the payment ledger: charges, refunds, driver earnings, and payouts | R6, R7, R10 | proposed |
| PayoutJob | Process | Runs the weekly payout to drivers | R7 | proposed |
| RatingService | Process | Records a rating from each side after a completed trip | R8 | proposed |
| PaymentProvider | External | Takes card charges and refunds and sends bank transfers | R6, R7, R10 | proposed |
| MapProvider | External | Supplies map tiles, routes, ETAs, and route distance | R2, R3, R4, R5 | proposed |
