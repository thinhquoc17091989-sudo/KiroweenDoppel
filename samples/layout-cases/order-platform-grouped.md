# order-platform-grouped

The same 24 elements and 38 links as `order-platform.md`, with the subsystems the design
actually has written down as mermaid `subgraph` blocks. Nothing here is implemented; it
exists so the grouped layout and the bus lines can be looked at side by side with the flat
version of the same architecture.

```mermaid
flowchart TD
  subgraph clients[Clients]
    Storefront[/Storefront/]
    AdminConsole[/Admin console/]
    MobileApp[/Mobile app/]
  end

  subgraph edge[Edge]
    Gateway[API gateway]
    AuthService[Auth service]
    SessionCache[(Session cache)]
  end

  subgraph catalog[Catalog]
    CatalogService[Catalog service]
    SearchService[Search service]
    PricingService[Pricing service]
    CatalogStore[(Catalog store)]
  end

  subgraph ordering[Ordering]
    CartService[Cart service]
    OrderService[Order service]
    OrderStore[(Order store)]
    OrderPlaced>Order placed events]
    OrderSnapshot([Order snapshot])
  end

  subgraph payments[Payments]
    PaymentService[Payment service]
    PaymentEvents>Payment events]
    PaymentGateway[[Payment provider]]
  end

  subgraph fulfilment[Fulfilment]
    FulfilmentService[Fulfilment service]
    Warehouse[(Warehouse ledger)]
    Carrier[[Carrier API]]
  end

  subgraph notifications[Notifications]
    NotificationService[Notification service]
    EmailProvider[[Email provider]]
  end

  ReportingService[Reporting service]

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
