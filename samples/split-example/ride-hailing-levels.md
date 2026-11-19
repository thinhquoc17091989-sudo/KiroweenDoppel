# ride-hailing

Ride hailing, drawn as an overview whose blocks are subsystems and a diagram for each of the two
big ones. The same eighteen blocks Kiro drew as one tangle (`samples/kiro-trials/rides.md`), split
the way the steering says to. **Written by hand to show the shape, not by Kiro.**

## Requirements

- R1: A rider requests a ride from a pickup point to a destination.
- R2: A rider sees the assigned driver approach on a map.
- R3: A driver accepts a trip and navigates to the rider, then to the destination.
- R4: The system matches the nearest available driver to a requested trip.
- R5: The fare comes from route distance and time, multiplied by a surge factor when requests outnumber available drivers.
- R6: The rider is charged when a trip completes.
- R7: Drivers are paid out weekly.
- R8: The rider and the driver each rate the other after a trip.
- R9: Support staff review trips.
- R10: Support staff refund a fare.

```mermaid
flowchart LR
  RiderApp[/Rider app/]
  DriverApp[/Driver app/]
  StaffConsole[/Support console/]

  %% detail: ride-hailing/trip-booking
  TripBooking[Trip booking]
  %% detail: ride-hailing/pricing-and-payments
  Money[Pricing and payments]
  RatingService[Rating service]

  PaymentProvider[[Payment provider]]
  MapProvider[[Map and routing provider]]

  RiderApp -->|request ride| TripBooking
  DriverApp -->|accept, start, complete| TripBooking
  TripBooking -->|trip status, driver position| RiderApp
  TripBooking -->|trip status| DriverApp
  TripBooking -->|quote fare| Money
  TripBooking -->|trip completed| RatingService
  TripBooking -->|trip completed: charge| Money
  StaffConsole -->|review trips| TripBooking
  StaffConsole -->|refund fare| Money
  Money -->|charge, refund, transfer| PaymentProvider
  TripBooking -->|routes, ETAs| MapProvider
  Money -->|route distance| MapProvider
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| RiderApp | Lets a rider request a ride, see the fare, and follow the driver on a map | R1, R2 | proposed |
| DriverApp | Lets a driver accept trips, see the route, and navigate | R3 | proposed |
| StaffConsole | Lets support staff look up trips and issue refunds | R9, R10 | proposed |
| TripBooking | Takes a ride request and runs the trip: matches a driver, tracks the trip, and reports its progress | R1, R2, R3, R4, R9 | proposed |
| Money | Prices a trip, charges the rider, refunds fares, and pays drivers out each week | R5, R6, R7, R10 | proposed |
| RatingService | Records a rating from each side after a completed trip | R8 | proposed |
| PaymentProvider | Takes card charges and refunds and sends bank transfers | R6, R7, R10 | proposed |
| MapProvider | Supplies map tiles, routes, ETAs and route distance | R2, R3, R4, R5 | proposed |

# ride-hailing/trip-booking

The inside of the trip booking subsystem.

```mermaid
flowchart LR
  TripApi[Trip API]
  Matcher[Driver matcher]
  LocationService[Location service]
  DriverLocations[(Driver locations)]
  TripStore[(Trip store)]
  TripEvents>Trip events]
  RealtimeGateway[Realtime gateway]
  MapProvider[[Map and routing provider]]

  TripApi -->|find driver| Matcher
  TripApi -->|save trip| TripStore
  TripApi -->|publish trip event| TripEvents
  Matcher -->|nearby drivers| LocationService
  Matcher -->|ETA| MapProvider
  LocationService -->|save position| DriverLocations
  LocationService -->|driver position| RealtimeGateway
  TripEvents -->|trip updates| RealtimeGateway
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| TripApi | Creates trips and moves each one through requested, accepted, started, and completed | R1, R3, R9 | proposed |
| Matcher | Picks the nearest available driver for a requested trip | R4 | proposed |
| LocationService | Records driver GPS pings and answers nearby-driver queries | R2, R4 | proposed |
| DriverLocations | Holds the latest position of each online driver | R2, R4 | proposed |
| TripStore | Holds trips and their ratings | R1, R8, R9 | proposed |
| TripEvents | Carries trip lifecycle events to the rest of the system | R2, R6, R8 | proposed |
| RealtimeGateway | Pushes driver position and trip status to open rider and driver apps | R2, R3 | proposed |
| MapProvider | Supplies routes and ETAs | R4 | proposed |

# ride-hailing/pricing-and-payments

The inside of the pricing and payments subsystem.

```mermaid
flowchart LR
  FareService[Fare service]
  SurgePricing[Surge pricing]
  PaymentService[Payment service]
  PaymentStore[(Payment ledger)]
  PayoutJob[Weekly payout job]
  PaymentProvider[[Payment provider]]

  FareService -->|surge factor| SurgePricing
  PaymentService -->|charge, refund, transfer| PaymentProvider
  PaymentService -->|ledger entries| PaymentStore
  PayoutJob -->|weekly payout run| PaymentService
  PayoutJob -->|read driver earnings| PaymentStore
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| FareService | Quotes and finalizes a fare from route distance, trip time, and the surge factor | R5 | proposed |
| SurgePricing | Computes the surge factor for an area from open requests and available drivers | R5 | proposed |
| PaymentService | Charges riders, issues refunds, and records every money movement in the ledger | R6, R7, R10 | proposed |
| PaymentStore | Holds the payment ledger: charges, refunds, driver earnings, and payouts | R6, R7, R10 | proposed |
| PayoutJob | Runs the weekly payout to drivers | R7 | proposed |
| PaymentProvider | Takes card charges and refunds and sends bank transfers | R6, R7, R10 | proposed |
