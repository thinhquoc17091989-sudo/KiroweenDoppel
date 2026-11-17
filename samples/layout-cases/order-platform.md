# order-platform

A deliberately hard diagram for checking the layout: 24 elements across all six kinds, 38
links, several that skip a column, a few that point back up the flow, and two stores that
many things write to. Nothing here is implemented; it exists to be looked at.

```mermaid
flowchart TD
  Storefront[/Storefront/]
  AdminConsole[/Admin console/]
  MobileApp[/Mobile app/]

  Gateway[API gateway]
  AuthService[Auth service]
  CatalogService[Catalog service]
  SearchService[Search service]
  CartService[Cart service]
  PricingService[Pricing service]
  OrderService[Order service]
  PaymentService[Payment service]
  FulfilmentService[Fulfilment service]
  NotificationService[Notification service]
  ReportingService[Reporting service]

  OrderPlaced>Order placed events]
  PaymentEvents>Payment events]

  CatalogStore[(Catalog store)]
  OrderStore[(Order store)]
  SessionCache[(Session cache)]
  Warehouse[(Warehouse ledger)]

  PaymentGateway[[Payment provider]]
  Carrier[[Carrier API]]
  EmailProvider[[Email provider]]

  OrderSnapshot([Order snapshot])

  Storefront --> Gateway
  MobileApp --> Gateway
  AdminConsole --> Gateway
  Gateway --> AuthService
  Gateway --> CatalogService
  Gateway --> SearchService
  Gateway --> CartService
  Gateway --> OrderService
  Gateway --> ReportingService
  AuthService --> SessionCache
  CatalogService --> CatalogStore
  SearchService --> CatalogStore
  CatalogService --> PricingService
  CartService --> PricingService
  CartService --> SessionCache
  CartService --> OrderService
  PricingService --> CatalogStore
  OrderService --> OrderStore
  OrderService --> PaymentService
  OrderService --> OrderPlaced
  OrderService --> OrderSnapshot
  PaymentService --> PaymentGateway
  PaymentService --> PaymentEvents
  PaymentEvents --> OrderService
  OrderPlaced --> FulfilmentService
  OrderPlaced --> NotificationService
  FulfilmentService --> Warehouse
  FulfilmentService --> Carrier
  FulfilmentService --> OrderStore
  NotificationService --> EmailProvider
  NotificationService --> OrderSnapshot
  ReportingService --> OrderStore
  ReportingService --> Warehouse
  ReportingService --> CatalogStore
  AdminConsole --> ReportingService
  SearchService --> SessionCache
  CartService --> CatalogService
  FulfilmentService --> NotificationService
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| Storefront | Browse, search and buy as a customer | R1 | proposed |
| AdminConsole | Inspect orders and stock as staff | R12 | proposed |
| MobileApp | The same journey on a phone | R1 R2 | proposed |
| Gateway | Route every call and enforce auth | R3 | proposed |
| AuthService | Issue and check sessions | R3 | proposed |
| CatalogService | Serve product detail and stock counts | R4 | proposed |
| SearchService | Answer free text product queries | R5 | proposed |
| CartService | Hold a basket until it is ordered | R6 | proposed |
| PricingService | Work out price, tax and discounts | R7 | proposed |
| OrderService | Own an order through its whole life | R8 | proposed |
| PaymentService | Take money and record the result | R9 | proposed |
| FulfilmentService | Pick, pack and hand to a carrier | R10 | proposed |
| NotificationService | Tell the customer what happened | R11 | proposed |
| ReportingService | Answer questions about past orders | R12 | proposed |
| OrderPlaced | Buffers orders awaiting fulfilment | R8 R10 | proposed |
| PaymentEvents | Carries payment results back | R9 | proposed |
| CatalogStore | Products, stock levels and prices | R4 | proposed |
| OrderStore | Orders and their history | R8 | proposed |
| SessionCache | Sessions and in-flight baskets | R3 R6 | proposed |
| Warehouse | What is physically where | R10 | proposed |
| PaymentGateway | The provider that moves the money | R9 | proposed |
| Carrier | The courier that ships the parcel | R10 | proposed |
| EmailProvider | Sends the mail we compose | R11 | proposed |
| OrderSnapshot | The shape other services read an order as | R8 | proposed |
