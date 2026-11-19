# retail-sales-analytics

New feature. Sales events from stores and the web shop are ingested, cleaned and deduplicated,
validated (failures go to a quarantine for review), loaded into a warehouse, turned into daily
sales and stock reports, and explored by analysts in a BI dashboard.

Requirements, as numbered here for the Components table (no numbered list existed yet):
R1 ingest sales events from stores and the web shop; R2 clean and deduplicate events;
R3 validate events and quarantine failures for review; R4 load validated events into the
warehouse; R5 compute daily sales and stock reports; R6 let analysts explore data in a BI dashboard.

```mermaid
flowchart LR
  StorePos[[Store POS]]
  WebShop[[Web shop]]

  subgraph ingestion[Sales ingestion]
    SalesIntake[Sales event intake]
    SalesQueue>Raw sales event queue]
  end

  subgraph quality[Data quality]
    Cleaner[Clean and deduplicate]
    Validator[Validate events]
    Quarantine[(Quarantine store)]
    QuarantineReview[/Quarantine review/]
  end

  subgraph reporting[Warehouse and reporting]
    WarehouseLoader[Warehouse loader]
    Warehouse[(Sales warehouse)]
    DailyReport[Daily sales and stock report]
    ReportMart[(Report marts)]
  end

  subgraph analyst[Analyst access]
    BiDashboard[/BI dashboard/]
  end

  StorePos --> SalesIntake
  WebShop --> SalesIntake
  SalesIntake --> SalesQueue
  SalesQueue --> Cleaner
  Cleaner --> Validator
  Validator -->|valid| WarehouseLoader
  Validator -->|invalid| Quarantine
  Quarantine --> QuarantineReview
  QuarantineReview -.->|corrected records| Validator
  WarehouseLoader --> Warehouse
  Warehouse --> DailyReport
  DailyReport --> ReportMart
  ReportMart --> BiDashboard
  Warehouse --> BiDashboard
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| StorePos | Emits sale events from store registers | R1 | proposed |
| WebShop | Emits sale events from web orders | R1 | proposed |
| SalesIntake | Accepts sale events from sources and enqueues them unchanged | R1 | proposed |
| SalesQueue | Buffers raw sale events between intake and cleaning | R1 | proposed |
| Cleaner | Normalises fields and drops duplicate sale events by event id | R2 | proposed |
| Validator | Checks each event against the sales rules and routes it to load or quarantine | R3 | proposed |
| Quarantine | Stores rejected events together with the reason they failed | R3 | proposed |
| QuarantineReview | Lets a reviewer inspect, correct or discard quarantined events | R3 | proposed |
| WarehouseLoader | Loads validated events into warehouse tables without creating duplicates on retry | R4 | proposed |
| Warehouse | Holds the cleaned sales history for analysis | R4 | proposed |
| DailyReport | Computes daily sales and stock totals per store and product | R5 | proposed |
| ReportMart | Holds the daily report tables the dashboard reads | R5 | proposed |
| BiDashboard | Lets analysts explore sales and stock through charts and filters | R6 | proposed |
