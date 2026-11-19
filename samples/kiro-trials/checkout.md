# checkout

Proposed new diagram for the online shop checkout. Nothing here is approved, and no code
is generated from it until a reviewer approves it in Doppel.

```mermaid
flowchart LR
  subgraph storefront[Storefront]
    CartReview[/Cart review/]
    ShippingForm[/Shipping details/]
    PaymentChoice[/Card or PayPal payment/]
  end
  subgraph checkout[Checkout]
    CheckoutApi[Checkout API]
    StockReservation[Stock reservation]
    StockStore[(Stock store)]
    FraudCheck[Fraud check]
    FraudReviewQueue>Fraud review queue]
  end
  subgraph orders[Orders]
    OrderService[Order service]
    OrderStore[(Order store)]
    ConfirmationEmail[Confirmation email]
    FulfilmentQueue>Warehouse fulfilment queue]
  end
  PaymentProvider[[Card and PayPal provider]]
  EmailProvider[[Email provider]]
  Warehouse[[Warehouse system]]

  CartReview --> ShippingForm --> PaymentChoice --> CheckoutApi
  CheckoutApi --> StockReservation --> StockStore
  CheckoutApi --> FraudCheck
  FraudCheck -->|suspicious| FraudReviewQueue
  FraudCheck -->|ok| CheckoutApi
  CheckoutApi --> PaymentProvider
  CheckoutApi --> OrderService --> OrderStore
  OrderService --> ConfirmationEmail --> EmailProvider
  OrderService --> FulfilmentQueue --> Warehouse
```

| Element | Kind | Responsibility | Status |
|---|---|---|---|
| CartReview | screen | Shows the cart lines and totals for the customer to confirm | proposed |
| ShippingForm | screen | Collects and validates the shipping address | proposed |
| PaymentChoice | screen | Lets the customer pay by card or PayPal and starts payment | proposed |
| CheckoutApi | service | Runs checkout in order: reserve stock, fraud check, take payment, create order | proposed |
| StockReservation | service | Holds stock for a checkout while payment is pending, and releases it on failure or timeout | proposed |
| StockStore | datastore | Stores stock levels and active reservations | proposed |
| FraudCheck | service | Scores each order and flags suspicious ones | proposed |
| FraudReviewQueue | queue | Holds flagged orders until a fraud reviewer decides | proposed |
| PaymentProvider | external | Takes card and PayPal payments and reports the result | proposed |
| OrderService | service | Creates the order after payment succeeds and passes it on to fulfilment | proposed |
| OrderStore | datastore | Stores orders and their status | proposed |
| ConfirmationEmail | service | Builds and sends the order confirmation email | proposed |
| EmailProvider | external | Delivers email to the customer | proposed |
| FulfilmentQueue | queue | Buffers orders waiting for the warehouse | proposed |
| Warehouse | external | Picks, packs and ships the order | proposed |
