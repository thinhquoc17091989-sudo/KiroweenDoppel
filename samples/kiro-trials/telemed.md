# telemedicine-platform

```mermaid
flowchart LR
  PatientPortal[/Patient portal/]
  DoctorConsole[/Doctor console/]
  IdP[[Identity provider]]
  VideoVendor[[Video vendor]]
  Pharmacy[[Pharmacy network]]
  Payer[[Insurance payer]]
  SmsEmail[[SMS and email provider]]

  subgraph scheduling[Scheduling]
    BookingApi[Booking service]
    AppointmentStore[(Appointment store)]
  end

  subgraph visits[Video visits and clinical record]
    VisitService[Visit service]
    RecordService[Patient record service]
    ClinicalStore[(Clinical record store)]
    PrescriptionService[Prescription service]
  end

  subgraph billing[Billing]
    ClaimQueue>Claim queue]
    ClaimService[Claim service]
  end

  subgraph reminders[Reminders]
    ReminderQueue>Reminder queue]
    ReminderService[Reminder service]
  end

  subgraph access[Access and audit]
    ApiGateway[API gateway]
    AuditLogger[Audit logger]
    AuditLog[(Audit log)]
  end

  PatientPortal --> ApiGateway
  DoctorConsole --> ApiGateway
  PatientPortal --> VideoVendor
  ApiGateway --> IdP
  ApiGateway --> BookingApi
  ApiGateway --> VisitService
  ApiGateway --> RecordService
  ApiGateway --> PrescriptionService

  BookingApi --> AppointmentStore
  BookingApi --> ReminderQueue
  VisitService --> VideoVendor
  VisitService --> ClaimQueue

  RecordService --> ClinicalStore
  PrescriptionService --> ClinicalStore
  PrescriptionService --> Pharmacy

  ClaimQueue --> ClaimService
  ClaimService --> Payer

  ReminderQueue --> ReminderService
  ReminderService --> SmsEmail

  BookingApi --> AuditLogger
  VisitService --> AuditLogger
  RecordService --> AuditLogger
  PrescriptionService --> AuditLogger
  ClaimService --> AuditLogger
  AuditLogger --> AuditLog
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| PatientPortal | Lets patients book appointments, join their video visit, and receive reminders (src/patient-portal) | R1, R3, R6 | proposed |
| DoctorConsole | Lets doctors view their schedule and patient history, run a visit, and write notes and prescriptions (src/doctor-console) | R2, R3, R4 | proposed |
| IdP | Issues and verifies user identities for patients and doctors | R7 | proposed |
| VideoVendor | Hosts the video media for each visit | R3 | proposed |
| Pharmacy | Receives prescriptions for dispensing to the patient | R4 | proposed |
| Payer | Adjudicates insurance claims submitted by the clinic | R5 | proposed |
| SmsEmail | Delivers reminder messages to patients by SMS or email | R6 | proposed |
| BookingApi | Books, changes and cancels appointments, and returns doctor schedules (src/booking-api.ts) | R1, R2 | proposed |
| AppointmentStore | Stores appointment slots, bookings and their status | R1, R2 | proposed |
| VisitService | Opens a video room for a booked appointment, issues join tokens, and queues the finished visit for billing (src/visit-service.ts) | R3, R5 | proposed |
| RecordService | Reads patient history and saves in-visit notes (src/record-service.ts) | R2, R3, R7 | proposed |
| ClinicalStore | Stores patient history, visit notes and prescriptions | R2, R3, R4 | proposed |
| PrescriptionService | Saves prescriptions and sends them to the patient's pharmacy (src/prescription-service.ts) | R4 | proposed |
| ClaimQueue | Buffers finished visits waiting to be billed | R5 | proposed |
| ClaimService | Builds insurance claims from finished visits and submits them to the payer (src/claim-service.ts) | R5 | proposed |
| ReminderQueue | Buffers reminder jobs created when an appointment is booked | R6 | proposed |
| ReminderService | Sends appointment reminders to patients at the scheduled time (src/reminder-service.ts) | R6 | proposed |
| ApiGateway | Authenticates every request with the identity provider and routes it to one service (src/api-gateway.ts) | R7 | proposed |
| AuditLogger | Writes one audit entry for every read or write of patient data (src/audit-logger.ts) | R7 | proposed |
| AuditLog | Append-only record of who accessed which patient's data, and when | R7 | proposed |
