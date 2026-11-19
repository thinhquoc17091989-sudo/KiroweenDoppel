# online-learning-platform

```mermaid
flowchart LR
  subgraph access[Accounts and access]
    AccountService[Account service]
    UserDb[(User database)]
  end

  subgraph teaching[Course teaching]
    InstructorConsole[/Instructor console/]
    CourseApi[Course API]
    AssignmentService[Assignment service]
  end

  subgraph learning[Learning]
    LessonPlayer[/Lesson player/]
    QuizEngine[Quiz engine]
    ProgressTracker[Progress tracker]
    CertificateService[Certificate service]
    LearningDb[(Learning database)]
  end

  subgraph commerce[Commerce]
    CheckoutService[Checkout service]
    PaymentWebhookQueue>Payment webhook queue]
    EnrolmentService[Enrolment service]
    RefundService[Refund service]
    OrdersDb[(Order database)]
  end

  subgraph administration[Administration]
    AdminConsole[/Admin console/]
    ReportService[Report service]
  end

  MediaStore[(Media store)]
  Notifier[Notification service]
  PaymentProvider[[Payment provider]]
  VideoDelivery[[Video delivery CDN]]
  EmailProvider[[Email provider]]

  InstructorConsole -->|sign in| AccountService
  LessonPlayer -->|sign in| AccountService
  AdminConsole -->|sign in| AccountService
  AccountService --> UserDb

  InstructorConsole -->|authoring| CourseApi
  InstructorConsole -->|grading| AssignmentService
  CourseApi -->|upload videos| MediaStore
  CourseApi --> LearningDb

  LessonPlayer -->|lesson content| CourseApi
  LessonPlayer -->|stream video| VideoDelivery
  MediaStore -->|publish| VideoDelivery
  LessonPlayer -->|lesson done| ProgressTracker
  LessonPlayer -->|submit quiz| QuizEngine
  LessonPlayer -->|submit assignment| AssignmentService
  LessonPlayer -->|buy course| CheckoutService

  QuizEngine --> LearningDb
  QuizEngine -->|score| ProgressTracker
  AssignmentService --> LearningDb
  AssignmentService -->|submission files| MediaStore
  AssignmentService -->|feedback ready| Notifier
  ProgressTracker --> LearningDb
  ProgressTracker -->|course complete| CertificateService
  CertificateService --> MediaStore
  CertificateService --> LearningDb
  CertificateService -->|certificate issued| Notifier
  Notifier --> EmailProvider

  CheckoutService --> PaymentProvider
  PaymentProvider -->|payment events| PaymentWebhookQueue
  PaymentWebhookQueue --> CheckoutService
  CheckoutService --> OrdersDb
  CheckoutService -->|paid| EnrolmentService
  EnrolmentService --> LearningDb

  AdminConsole -->|users| AccountService
  AdminConsole -->|refunds| RefundService
  AdminConsole -->|reports| ReportService
  RefundService --> PaymentProvider
  RefundService --> OrdersDb
  RefundService -->|revoke access| EnrolmentService
  ReportService --> OrdersDb
  ReportService --> LearningDb
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| InstructorConsole | Lets instructors build courses and review and grade submissions | R1, R3 | proposed |
| LessonPlayer | Plays lessons and quizzes, accepts assignment uploads, and sends progress for enrolled students | R2 | proposed |
| AdminConsole | Lets admins manage users, refunds and reports | R6 | proposed |
| AccountService | Signs users in, checks roles on each request, and creates or disables accounts | R2, R6 | proposed |
| UserDb | Stores user accounts, roles and profiles | R6 | proposed |
| CourseApi | Saves course structure, lessons, quizzes and assignment briefs, and serves lesson content to enrolled students | R1, R2 | proposed |
| AssignmentService | Accepts assignment submissions and saves instructor grades and feedback | R2, R3 | proposed |
| QuizEngine | Marks quiz answers and stores attempt scores | R2 | proposed |
| ProgressTracker | Records lessons, quizzes and assignments completed per student, and starts certification when a course is complete | R2, R5 | proposed |
| CertificateService | Generates a certificate PDF with a verification code when a course is complete | R5 | proposed |
| LearningDb | Stores courses, lessons, quiz attempts, submissions, grades, progress and certificate records | R1, R2, R3, R5 | proposed |
| CheckoutService | Starts course payments and creates orders from confirmed payment events | R4 | proposed |
| PaymentWebhookQueue | Buffers payment provider events until CheckoutService processes them | R4 | proposed |
| EnrolmentService | Grants or revokes a student's access to a course after payment or refund | R2, R4, R6 | proposed |
| RefundService | Issues refunds through the payment provider and revokes the matching access | R6 | proposed |
| OrdersDb | Stores orders, payments and refunds | R4, R6 | proposed |
| ReportService | Produces revenue, enrolment and completion reports from order and learning data | R6 | proposed |
| MediaStore | Stores course videos, assignment files and certificate PDFs | R1, R2, R5 | proposed |
| Notifier | Sends notifications for graded feedback and issued certificates | R3, R5 | proposed |
| PaymentProvider | Takes course payments and processes refunds | R4, R6 | proposed |
| VideoDelivery | Streams course videos to students | R2 | proposed |
| EmailProvider | Delivers notification emails | R3, R5 | proposed |

Requirements:
- R1: Instructors create courses with videos, quizzes and assignments.
- R2: Students enrol, watch lessons, take quizzes, submit assignments and track progress.
- R3: Instructors grade assignments and give feedback.
- R4: Students pay for courses.
- R5: Students receive a certificate on course completion.
- R6: Admins manage users, refunds and reports.
