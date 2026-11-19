# meeting-room-booking

```mermaid
flowchart TD
  subgraph booking[Room booking]
    BookingUi[/Booking screens/]
    RoomSearch[Room search]
    BookingService[Booking service]
    BookingStore[(Room and booking store)]
  end
  subgraph calendar[Calendar and reminders]
    SyncQueue>Calendar sync queue]
    CalendarSync[Calendar sync worker]
    ReminderScheduler[Reminder scheduler]
    NotificationSender[Notification sender]
  end
  subgraph facilities[Facilities administration]
    AdminDashboard[/Facilities dashboard/]
    RoomAdmin[Room admin service]
    UtilisationReport[Utilisation report]
  end
  IdentityProvider[[Company identity provider]]
  GraphApi[[Microsoft Graph]]
  BookingUi -->|search| RoomSearch
  BookingUi -->|book or cancel| BookingService
  BookingUi -->|sign in| IdentityProvider
  AdminDashboard -->|sign in| IdentityProvider
  RoomSearch -->|read free rooms| BookingStore
  BookingService -->|insert booking| BookingStore
  BookingService -->|confirmation| NotificationSender
  BookingService -->|booking changed| SyncQueue
  SyncQueue --> CalendarSync
  CalendarSync -->|create or update event| GraphApi
  CalendarSync -->|store Outlook event id| BookingStore
  ReminderScheduler -->|find meetings starting soon| BookingStore
  ReminderScheduler -->|reminder| NotificationSender
  NotificationSender -->|send mail| GraphApi
  AdminDashboard -->|add or close room| RoomAdmin
  RoomAdmin -->|write room| BookingStore
  AdminDashboard -->|view report| UtilisationReport
  UtilisationReport -->|read bookings| BookingStore
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| BookingUi | Shows the room search and booking screens to employees | R1 R2 | approved |
| RoomSearch | Lists rooms free for a given time and capacity, excluding closed rooms | R1 | approved |
| BookingService | Creates and cancels bookings and triggers confirmation and calendar sync | R2 R4 | approved |
| BookingStore | Holds rooms and bookings and rejects any overlapping booking for the same room with a database exclusion constraint | R2 R6 | approved |
| SyncQueue | Buffers booking changes so calendar sync can retry without blocking the booking | R3 | approved |
| CalendarSync | Creates, updates and deletes the Outlook event for each booking and stores its id | R3 | approved |
| ReminderScheduler | Finds meetings that start in 15 minutes and asks for a reminder to be sent | R5 | approved |
| NotificationSender | Builds and sends confirmation and reminder emails | R4 R5 | approved |
| AdminDashboard | Shows room management and utilisation screens to facilities staff | R6 R7 | approved |
| RoomAdmin | Adds rooms and closes rooms so that closed rooms are not bookable | R6 | approved |
| UtilisationReport | Calculates booked hours per room per week | R7 | approved |
| IdentityProvider | Signs employees and facilities staff in and tells the app their role | R8 | approved |
| GraphApi | Writes Outlook calendar events and sends mail for the company tenant | R3 R4 R5 | approved |

| Requirement | Statement |
|---|---|
| R1 | Employees search for a free room by time and capacity. |
| R2 | Employees book a free room. A double booking is impossible. |
| R3 | Each booking syncs to the employee's Outlook calendar. |
| R4 | Each booking sends the employee an email confirmation. |
| R5 | Each booking sends the employee an email reminder 15 minutes before it starts. |
| R6 | Facilities staff add or close rooms in an admin dashboard. |
| R7 | Facilities staff see room utilisation by week. |
| R8 | Employees and facilities staff sign in with the company account. (Assumed. The brief does not say this.) |
