# Trazo sample project: what it must show

The sample is Trazo's demo. Every feature of the library must be visible on it, with made-up data. `packages/format/test/sample.test.ts` checks it: a key of the flow or config format that no file of the sample uses fails the tests, unless it is listed there with its reason. It is shaped like a real product: a mobile app (iOS, Android, web build), two web sites and an API. Domain: people ask for help with a problem, staff review it, a partner office meets them, the case is closed. Nothing in it names a real product.

## Targets

| Target | Kind | What it is |
|---|---|---|
| `mobile` | app (iOS, Android, web) | the person asking for help |
| `backoffice` | site | staff who review requests |
| `partner` | site | partner offices that meet the person |
| `api` | backend | test hooks: reset, seed, clock |

## Mobile screens (30)

| Group | Screen (name) | States worth a capture |
|---|---|---|
| Start | `welcome` "Are you already registered?" | normal |
| Start | `intro-1` "Tell us what happened", `intro-2` "We review it", `intro-3` "We meet you" | normal |
| Account | `login` "Welcome back" | normal, wrong PIN error |
| Register | `for-whom` "Who is the request for?" | "For me" / "For someone else" fork |
| Register | `your-details` "Your details" | empty, validation error |
| Register | `their-details` "Their details" (only "For someone else") | normal |
| Register | `id-document` "Identification" (number + photo of the document) | before photo, photo added |
| Register | `contact` "Phone and email" | normal, invalid email error |
| Register | `pin` "Choose a PIN", `pin-confirm` "Repeat your PIN" | match, mismatch error |
| Register | `tutorial` "How it works" | normal |
| Register | `survey` "Two quick questions" | normal, skipped |
| Home | `home` "Hi, Ana" | empty ("No requests yet"), with requests, offline banner |
| Request | `new-category` "What kind of help?" (Repair, Paperwork, Health, Other) | normal |
| Request | `new-details` "Describe it" | normal, too short error |
| Request | `new-photos` "Add photos" (up to 3; native picker vs file input on web) | 0, 1, 3 photos |
| Request | `new-review` "Check and send" | normal |
| Request | `sent` "Request sent" (shows the id) | normal |
| Lists | `my-requests` "My requests" | empty, mixed statuses, filtered |
| Case | `request` "Request #1001" (status timeline) | each status |
| Case | `chat` "Messages" | staff messages, system messages ("Status: Approved") |
| Case | `needs-info` "We need two more details" (questions sent by staff) | normal, partly filled |
| Case | `choose-location` "Where do you want to meet?" (3 partner offices) | normal, one selected |
| Case | `appointment` "Your appointment" (date, office, map) | normal |
| Case | `attended` "Did you attend?" | normal |
| Case | `rating` "How did it go?" | normal |
| Case | `closed` "Request closed" | approved and closed, not approved |
| Profile | `profile` "Profile" (text size, language, log out) | normal, large text |

## Back office screens (8)

`bo-login`, `bo-inbox` (tabs: New, In review, Needs info, Approved, Closed), `bo-request` (timeline, photos, chat panel, actions), `bo-ask-info` (pick questions, modal), `bo-approve` (choose partner office and dates, modal), `bo-reject` (reason, modal), `bo-chat`, `bo-person` (profile of the person).

## Partner portal screens (4)

`pa-login`, `pa-today` "Today's appointments", `pa-appointment` (details, the request's summary), `pa-attended` "Mark as attended" (modal).

## Statuses (one state machine, shown in the app, back office and partner portal)

New → In review → Needs info → In review → Approved → Scheduled → Attended → Closed. Also In review → Not approved → Closed.

## Flows (22)

| Category (folder) | Flow (short name) | Title shown in the viewer | Targets | Shows |
|---|---|---|---|---|
| registration | `register-for-me` | Person registers and uploads their ID photo | mobile | the main fork, `from:` reuse |
| registration | `register-for-someone-else` | Someone registers on behalf of another person | mobile | the other branch, extra screen |
| account | `login` | Returning person logs in, first with a wrong PIN | mobile | wrong PIN error state |
| requests | `new-request` | Person sends a request with photos | mobile | one `upload` step on every platform (the system photo picker on a phone, a file input on web) |
| requests | `empty-home` | New person sees an empty home and no requests | mobile | empty states |
| requests | `offline` | Person loses connection while checking a request | mobile + api | the API's test hook drops the network: offline banner; `use:` a flow whole |
| requests | `photo-denied` | Person who refuses the photos and the camera sees how to turn them on | mobile (phones) | `permissions:`, refused before and refused when asked |
| requests | `hold-and-swipe` | Person opens a request's menu by holding it and marks a message read with a swipe | mobile | `longPress`, `swipe`; on the web, a hold that is measured |
| requests | `large-photo` | Person adds a 12-megapixel photo | mobile + api | a file made outside the repo by a command (`run:`), named by a value of the environment |
| backoffice | `ask-info` | Staff ask the person for more information | backoffice | modal, chat |
| cases | `case-happy-path` | A request goes from sent to approved, attended and rated | mobile + backoffice + partner + api | **the cross-system scenario**, below |
| cases | `case-not-approved` | A request is not approved and the person is told why | mobile + backoffice | the reject branch |
| cases | `attach-document` | Person attaches a document to their answers | mobile | the system Files picker; on the web, a file dropped on the page |
| cases | `needs-info-notification` | Staff ask for details and the person opens the request from the notification | mobile (phones) + backoffice + api | **a notification**, with the app in the background and closed; a call that waits for a queue |
| backoffice | `staff-asks-info` | Staff take a request and ask the person two questions | backoffice | a piece for other flows (`needs:`); never runs alone |
| partner | `partner-day` | Partner office checks in the day's appointments | partner | a site-only flow |
| accessibility | `large-text` | Person uses the app with large text | mobile | accessibility setting changes every screen |
| accessibility | `phone-large-text` | Person whose phone has text at twice the size logs in and opens their profile | mobile (phones) | `fontScale:`, the phone's own text size; a button the keyboard covers; a mask that is a rectangle (Android's scroll bar) |
| account | `profile-logout` | Person opens their profile and logs out | mobile | back to `welcome` |
| account | `sign-in` | Registered person logs in with their name and PIN | mobile | a piece for other flows (`needs:`) |
| account | `sign-in-shortcut` | Registered person starts already logged in | mobile + api | `shortcut:`, taken with `--speed fast`: a link for tests on phones, the page's storage on the web |
| account | `stay-signed-in` | Person closes the app and is still logged in when it opens again | mobile + api | `restart`, and a link that opens the app when it is closed |

### The cross-system scenario: `case-happy-path`

1. mobile: register for someone else, send a Repair request with 2 photos (`save: requestId`)
2. backoffice: open the request, Assign to me, Ask for info (2 questions)
3. mobile: the chat shows the staff message; "My requests" shows "Needs info"; fill `needs-info`
4. backoffice: Approve, pick 3 partner offices
5. mobile: `choose-location`, pick one; `appointment` shows the date
6. api: move the test clock to the appointment day
7. partner: `pa-today` lists it; Mark as attended
8. mobile: `attended` → `rating` → `closed`; "My requests" shows "Closed"; chat shows every status message

## Versions of the sample, to create a history

The sample app reads `SAMPLE_VERSION` (1 to 8). Each version applies the changes below, so one script can produce 8 runs on each platform and fill a realistic history without editing code by hand. Each row is a kind of change Trazo must detect and show.

| Version | Change in the sample | What Trazo must show | Label it should get |
|---|---|---|---|
| 1 | baseline | every screen and flow, first captures | — |
| 2 | "My requests" refresh broken on Android only | run failed on Android at step 3 ("Needs info" not visible after 15 s); iOS and web pass | bug |
| 3 | fix of v2; "Send" → "Send request", button blue → green | text change + color change on `new-review` | intended |
| 4 | "Add photos" moved under the description; new "Urgent" switch on `new-details`; timestamps in chat change every run but are masked | layout move, element added; masked area not counted | intended |
| 5 | `intro-1`, `intro-2`, `intro-3` become one `intro`; `your-details` renamed `about-you` (same fields) | possible merge 3 → 1; rename by similarity (in `register-for-someone-else`, a rename the flow declares: `replaces:`) | intended |
| 6 | `tutorial` removed; reject branch gets a new screen `not-approved-why` in the app and `bo-reject` asks for a category | screen gone; new screens on a branch; site change | intended |
| 7 | `contact` split into `phone` and `email`; on Android the "Continue" button of `choose-location` is pushed off screen by a long office name | possible split 1 → 2; Android-only regression | split intended, Android one bug |
| 8 | web build gets a two-pane layout at 1024 px and wider; large-text mode clips the `appointment` title on iOS | web-only change at a second web profile; accessibility regression | intended, bug |

## Profiles captured

`ios-iphone-15`, `android-pixel-7`, `web-390`, `web-1280` (app web build), `site-1440` (back office), `site-1024` (partner portal, a tablet), plus `…-text200` on phones for the `phone-large-text` flow.
