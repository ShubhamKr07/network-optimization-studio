# PRD v2 — Instructor Panel

> **Repo copy.** Exported 2027-01-01 from the claude.ai doc https://claude.ai/artifact/1AUqsWieUBWberMFCtuCLH. The doc is the editable source; re-export this file if it changes. The export drops the phasing diagram; its text summary is kept under "Phasing and release gates". This PRD supersedes `docs/superpowers/specs/2026-12-04-instructor-panel-prd.md` (v1, revision 24).

Jan 1, 2027 · @Shubham

The instructor panel gives each instructor their own classes: a class link and invites, labs on or off per class, a weekly view of what the class is stuck on, and a teaching style that is drafted, tried and published. This version replaces PRD v1 and is the one to build from.

|  |  |
| --- | --- |
| **Status** | Approved for spec and planning |
| **Version** | 2.0 |
| **Supersedes** | [PRD v1 — WatBot Instructor Panel](https://claude.ai/artifact/6LWbPhL5ndTLXfqMR9ZdYa) (revision 24, Dec 4, 2026) |
| **Prototype** | [Instructor panel, trimmed](https://claude.ai/artifact/ANTEHJZec8ktg23nXqtudc) |
| **Data map** | [Instructor panel data map](https://claude.ai/artifact/JGQLANZMvBAuXvmdScYxAV) |
| **Repo copy** | `docs/superpowers/specs/2027-01-01-instructor-panel-prd-v2.md` |

## Problem and goals

WatBot is live in every chapter lab, but an instructor can't see what their class is stuck on, choose which labs the class opens, or shape how WatBot teaches. Only the two web admins have a console, and it covers all users at once.

1. **Instructors run their own classes.** They create a cohort, bring students in by class link or emailed invite, turn labs on or off, and delete the cohort when the course ends.
2. **Instructors see what to cover in class.** This week shows the class's most shared mistakes, how well it understands each concept, questions the book doesn't cover, and activity by lab. All of it is class totals, never a named student.
3. **Instructors shape WatBot without touching prompts.** They pick one of three tested styles, add notes and up to two files of class material, try the draft in the labs themselves, then publish.
4. **Instructor access is checked.** A request passes an email check, an emailed code and an admin decision before the panel opens.

## Non-goals

- **Grading.** Nothing in the panel produces or feeds a grade.
- **Per-student views.** No browsing by student, no per-student rows, no messages to one student.
- **Free-text prompt editing.** Instructors choose bounded styles and write notes that sit below WatBot's locked rules.
- **Changes to the admin console.** It stays the two web admins' tool. Its only addition is the Instructor requests list.
- **Mastery modelling.** No BKT and no LLM judging mastery. Understanding is a rule over WatBot attempts and solves.
- **Integrations.** No LMS, no SSO, no co-instructors, no CSV export.

## Users

| User | What they do | What changes for them |
| --- | --- | --- |
| Instructor | Teaches with the book; runs one or more cohorts | Gets the panel at `/instructor` after an admin approves them |
| Student | Uses the chapter labs and WatBot; is in at most one cohort at a time | Joins by link or invite; sees a privacy notice; labs may be locked for their class |
| Web admin (owner and the course author) | Runs the site | Approves or declines instructor requests in the admin console; no instructor views |

## Settled decisions

Every product question raised in the prototype and the data map is decided. Requirements below follow these.

| # | Question | Decision |
| --- | --- | --- |
| D1 | What does a studio solve prove? | Practice. A solve moves a student from Not yet to Practicing, never to Got it. |
| D2 | When does a mistake show? | This week opens once the class has 10 joined members. A mistake then shows when 25% of the class share it, never fewer than 2 students. The instructor can change the share and the student count, down to 2 students. |
| D2b | When does a topic the book doesn't cover show? | Its own threshold, set separately, with the same default as mistakes. |
| D3 | Where do mistake names come from? | A nightly job groups each class's mistakes and names the groups. Instructors can rename, hide or add their own. Nothing shows until the morning after students write. |
| D3b | How do labels reach a message? | The concept is named live, from the chapter's approved concept list. The mistake is assigned by the nightly job. |
| D4 | How is a teaching change checked? | Style, notes and files are saved as a draft. The instructor tries the draft in their own labs, then publishes. No test data is deleted afterwards. |
| E1 | Who confirms their email? | Every new sign-up enters a 6-digit emailed code before logging in. Existing accounts log in as today. |
| E2 | Can an existing account use a domain-restricted class link? | Yes, without a code. One open cohort per student still applies. |
| E3 | Can an existing account ask for instructor access? | Yes. It goes through the email check, the emailed code and the admin decision, like a new request. It is never refused for being an existing account. |
| F1 | Where is text taken out of a class file? | In the instructor's browser. The server never parses a PDF, Word or PowerPoint file. |
| F2 | Do class files go through the draft? | Yes. Adding or removing a file joins the class's draft. |
| F3 | What about student details in class files? | Any passage with an email address is dropped before saving. Names get a warning only. |
| X1 | Can an instructor delete their account while they have cohorts? | No. They delete each cohort first, typing its name to confirm. |

## Phase 1: cohorts, access and activity

**IP-1.1 Sign-up with an emailed code.** The sign-up page asks Student or Instructor. Every new account is created as a student.

- A new account confirms its email with a 6-digit code before its first login. The code lasts 10 minutes and is stored hashed with a secret only the server holds.
- Five wrong tries end a code. After three new codes, the address waits an hour. A code works only in the browser that asked for it.
- Opening an emailed invite counts as confirming that address.
- Accounts created before launch log in exactly as today, with no code.

**IP-1.2 Instructor gate.** `/instructor` and every instructor API answer 404 to anyone without the instructor role, signed in or not. The studio shows the panel link only to instructors.

**IP-1.3 Instructor requests.**

- The email check returns pass, flag or stop. A stop is refused with the reason and an offer to continue as a student. Pass and flag go on.
- A faculty page link is required and must start with `http://` or `https://`.
- The request is saved only after the code is confirmed. An existing account asks from its account page, and the code goes to its account email.
- The server runs the same email rules as the page.
- The admin console's Instructor requests list groups requests into Flagged, No flags and Decided. Approving updates the request and `users.role` in one transaction. A decision can be undone.

**IP-1.4 Cohorts.** An instructor creates a cohort with a name (required) and a term. They can rename it, and delete it by typing its name. Deleting removes the class list, link, invites, mistake edits, styles, notes, class files and lab choices. Student accounts, chats and studio work stay.

**IP-1.5 Class link.**

- Each cohort has one link with a random code. The instructor can copy it, replace it (the old link stops working) or turn it off.
- An optional allowed domain limits who can use the link, matched against the account's email.
- A new student signs up through the link and confirms with the code. A signed-in existing student joins with no code.
- Joining a new class closes the old membership in the same step.
- A student who left or was removed can't rejoin by link. They need a new invite.

**IP-1.6 Emailed invites.** The instructor pastes addresses. Each becomes an invite row with a hashed token that lasts 14 days and works only for that address. Statuses come from dates: Not sent, Invited, Link ended, Joined, Left. Invites can be resent or cancelled. Removing a joined student closes their membership; later messages stop counting for the class.

**IP-1.7 What students see.** The join pages and WatBot's first open show the privacy notice. This ships in the same release as the updated Privacy Notice.

**IP-1.8 Labs on or off.** The Models page turns each lab on or off for the cohort, and changes apply at once.

- Off labs show Locked, and the server refuses their requests through the same path as today's chapter lock (`capabilities.locked`). WatBot makes the same check.
- Saved scenarios are kept and reopen when the lab comes back on.
- Lab ids are checked against each lab's `manifest.json`, and new labs start on. A student with no class has every lab.

**IP-1.9 Activity.** Each solve keeps its record when its scenario is deleted, and records which inputs the student changed. This week shows activity by lab: active students, students who solved, and students who were stuck or asked for the answer. A solve or chat counts for the class the student was in at that time.

## Phase 2: This week

**IP-2.1 Concept lists.** Each chapter has one approved concept list, a file in the repo drafted from the book's passages and approved by the owner. Chapter 3 comes first. Each concept also names the lab inputs related to it, so a solve can count as practice.

**IP-2.2 Live concept naming.** WatBot's existing reply step already names the message type. It now also names the concept.

- The concept list rides in the chapter part of the prompt, next to the book passages. The shared prompt and the tool definitions are unchanged, so prompt caching still works.
- The server keeps the concept only if it's on the chapter's list. Otherwise it saves none.
- The concept is saved on the student's message and never sent to their screen.

**IP-2.3 Nightly mistake grouping.**

- Once a night (US Central), a Haiku batch runs for each cohort and chapter that has new student messages.
- It groups the day's mistakes, names new groups, and assigns each message to one of the cohort's mistakes.
- When an instructor adds a mistake, the next run also sorts that cohort's earlier messages into it.
- A run never changes a name the instructor set. Running it again for the same night gives the same result.
- A failed run tries again the next night. This week shows when the last run finished.
- Only messages sent while the student was a member count. Only Anthropic sees the text, as today.

**IP-2.4 Class understanding.** For each concept, the page counts students as Not yet, Practicing or Got it. It is worked out on each load and never stored.

- **Practicing:** the student tried the concept with WatBot, or changed a related input and solved a lab (D1).
- **Got it:** the student explained it correctly to WatBot twice, without getting stuck in between.
- The page says the counts are not a grade.

**IP-2.5 Mistakes.**

- Mistakes are ranked by how many students share them, and only those that meet the cohort's threshold show (D2). The rest show as a held-back count.
- Each mistake opens to one example: a student message and WatBot's reply, with no name. More examples are one click away. Examples containing an email address or a member's name are dropped.
- The instructor can rename (and restore the original), hide (and bring back) or add a mistake. Each mistake links to its lab and its book section.

**IP-2.6 Questions the book doesn't cover.** The nightly run also groups each cohort's questions that fall outside the book into named topics, shown as counts with their own threshold (D2b).

**IP-2.7 Opening the page.** This week opens once the cohort has 10 joined members. Before then, the page shows Prepare for class: invite students, choose labs, and a note that mistakes appear the morning after students write. Cohort settings hold the four threshold values (share and students, for mistakes and for topics). They start at 25% and 2 students, and neither student count can go below 2.

## Phase 3: teaching style and class material

**IP-3.1 Teaching styles.** Three styles, each tested before release: Questions first, Hints first and Explain first. The page shows one student message answered all three ways. A student with no class gets WatBot's default style.

**IP-3.2 Teaching notes.** Up to 600 characters about the class. Notes sit below WatBot's locked rules: answers come only from the book and the class's material, and WatBot never gives the solution, the best sites or the full formulation.

**IP-3.3 Class material.**

- Up to two files per cohort, each a PDF, Word (.docx) or PowerPoint (.pptx) file of at most 3 MB.
- The instructor's browser takes the text out and sends only plain text, split into pages, slides or sections. The file itself is never uploaded or kept.
- The server checks the file count, the text length and the passage count again. It drops any passage that contains an email address, and tells the instructor how many were left out.
- The page warns against copyrighted material used without permission, answer keys and student names.
- When a student in the class asks a question, the three best-matching passages go to Claude after the book passages, found with the same full-text search the book uses. Students see a file's name when WatBot uses it, and can't open or download the file.

**IP-3.4 Draft, try, publish.** Each cohort has at most one draft, holding its style, notes and file changes together.

1. Saving a change adds it to the draft. Students keep the published version.
2. **Try in labs** opens the labs in a new tab with a banner: "Testing SCM 430's draft · Stop". The instructor's own WatBot uses the draft until they press Stop or publish. With no test running, it uses the default style.
3. **Publish** puts the whole draft live in one step. **Discard** drops it.
4. Every published style and notes version is kept, so Undo publishes the previous one again, and any past reply can be traced to the version that wrote it. A removed file is deleted when the draft is published; Undo doesn't bring it back.

Instructors are never cohort members, so their test chats never count in This week. Nothing is cleaned up after testing.

**IP-3.5 Release gate.** The shared prompt gains one slot for style, notes and class passages, which changes WatBot for everyone once. That change needs a passing run of the leak tests (FR-44). Notes and files each ship only after tests show they can't unlock an answer, including when an answer key is uploaded.

## Data model

Seven new tables, new columns on three existing tables, and no change to the other 14. The solver doesn't change: the panel decides whether a lab opens, never what the solver calculates.

| Table | Phase | Kind | What it holds |
| --- | --- | --- | --- |
| `instructor_requests` | 1 | New | One row per request: `user_id`, `faculty_url`, `flag_reason` (admin only), `status` (waiting, approved, declined), `decided_by`, `decided_at`, `created_at` |
| `cohorts` | 1 | New | One row per class: `instructor_id`, `name`, `term`, `student_domain`, `link_code`, `link_on`, `models_off`, `mistake_min_share`, `mistake_min_students`, `topic_min_share`, `topic_min_students`, `created_at` |
| `cohort_members` | 1 | New | One row per stay in a class: `cohort_id`, `user_id` (empty until joined), `email`, `invite_token_hash`, `invite_sent_at`, `invite_ends_at`, `joined_at`, `left_at`. The database enforces one open class per student and one open row per address in a class |
| `cohort_labels` | 2 | New | The cohort's mistakes and uncovered topics: `cohort_id`, `chapter`, `kind` (mistake or topic), `source` (nightly or instructor), `name`, `original_name`, `hidden_at`, `created_at` |
| `cohort_styles` | 3 | New | One row per saved version, only ever added: `cohort_id`, `style`, `note` (600 characters at most), `status` (draft or published), `published_at`, `created_at` |
| `cohort_files` | 3 | New | One row per class file, at most two published: `cohort_id`, `name`, `size_bytes`, `uploaded_by`, `published_at` (empty while in the draft), `removed_at` (set in the draft), `created_at` |
| `cohort_passages` | 3 | New | The text of each page, slide or section: `file_id`, `ordinal`, `body`, `tsv` (built by the database). Kept apart from `course_passages` so one class's material can't reach another class |
| `users` | 1 | New columns | `email_confirmed_at`, `email_code_hash`, `email_code_ends_at`, `email_code_tries`. All empty for current rows |
| `solve_jobs` | 1 | Changed | `scenario_id` becomes nullable, with `ON DELETE SET NULL`. New `changed_inputs` |
| `watbot_messages` | 2 | New columns | `concept` (named live) and `cohort_label_id` (set by the nightly run). Student messages only |

**Unchanged:** `sessions`, `feedback`, `scenarios`, `result_cache`, `course_passages`, `watbot_conversations`, `watbot_reports`, `watbot_feedback`, and the seven `road_*` tables. The `watbot_sessions` view is unchanged too.

**Kept outside the database on purpose:** the list of labs stays in each `manifest.json`; the concept lists live as one approved file per chapter in the repo; class understanding and membership status are worked out on read; the class a solve or chat belongs to comes from the member's join and leave dates.

## Privacy, security and guarantees

- **Ownership.** Every cohort query filters by the signed-in instructor's id. Another instructor's cohort, member, file or label answers 404, never 403.
- **Class totals only.** No view lists a named student's conversation or a per-student row. Examples carry no name and are dropped if they contain an email address or a member's name.
- **Small groups can be identified.** An instructor can lower a threshold to 2 students. The Privacy Notice says so.
- **Checks run on the server.** The email rules, the class link's domain, the file limits and the passage checks all run again on the server, because a check in the page can be bypassed.
- **Codes and tokens.** The 6-digit code and invite tokens are stored only as hashes, using the same scheme as password resets. Codes are rate-limited per address.
- **Locked rules.** Styles, notes and class passages are placed below WatBot's fixed rules and can't override them (IP-3.5).
- **Retention.** Deleting a cohort deletes its class list, labels, styles, notes and class passages. Student accounts, chats and studio work stay. Deleting a student account removes its solves and messages, as today.
- **Tests use real rows.** Each new row-shape test has at least one row produced by the real writer, not only a hand-built fixture.

## Phasing and release gates

Three phases ship in order, each on its own: every This week view needs cohorts, and the teaching controls change WatBot for everyone once.

*Diagram: Each phase ships on its own once its gate passes (phasing · 3 phases, 3 gates)*

| Phase | Gate before it ships | Contents |
| --- | --- | --- |
| Phase 1 · Cohorts and access | Schema in production first · Privacy Notice updated | Email code for new sign-ups · Instructor requests · Cohorts, class link, invites · Labs on or off, activity |
| Phase 2 · This week | Chapter 3 concepts approved · Phase 2 schema in production | Concepts named live · Nightly mistake grouping · Understanding and mistakes · Opens at 10 members |
| Phase 3 · Style and class material | Leak tests pass (FR-44) · Terms of Service updated | Three tested styles, notes · Class files, read in browser · Draft, try in labs, publish |

If the plan stops after Phase 1, instructors still have cohorts, class links, lab choices and activity, so nothing built is wasted.

## Changes from v1

| v1 item | In v2 |
| --- | --- |
| B1–B3 decision step (error, strategy and intention on every reply) | Dropped. Only the concept is added to the existing reply step |
| B4 starter questions ordered by the weakest concept | Dropped |
| C1 concept lists drafted from the book | Kept (IP-2.1) |
| C2 instructor concept overlay | Dropped. Concept lists are per chapter, with no edits per class |
| C3–C4 error labels grouped offline | Kept as the nightly per-class run, with rename, hide and add (IP-2.3) |
| D1 Needs attention, this week against last week | Replaced by This week's ranked mistakes |
| D2 mastery rule | Kept as Got it (IP-2.4), with solves counting as practice |
| D3 progress over time, D6 engagement, D7 CSV export | Dropped. Activity by lab stays (IP-1.9) |
| D5 examples, at least 25% of the cohort | Kept, with a threshold each instructor sets, never below 2 students |
| E2–E5 persona, tone, hint pace, strategies, approved examples, preview gate | Replaced by three tested styles, notes, class material and draft, try, publish |
| F3 BKT readiness check | Dropped |
| A7 co-instructors | Dropped |
| Not in v1 | Added: instructor requests with an email check and admin approval; emailed codes for new sign-ups; class link; labs on or off per class; class material; solve records kept when a scenario is deleted |

## Rejected alternatives

- **A separate `studio_activity` table.** `solve_jobs` already records the student, lab, status and finish time. Keeping its rows when a scenario is deleted, and adding `changed_inputs`, does the same job without a second write or a backfill.
- **Email confirmation for every existing account.** It would force every current account through a code at its next login. Only new sign-ups and instructor requests need it.
- **Parsing class files on the server.** It needs three new parsers and exposes the API to malformed files. The browser takes the text out instead.
- **Naming mistakes at reply time from a fixed list.** The nightly per-class run lets instructors add their own mistakes and keeps each class's names apart.
- **A test run on every style change** (115 messages, about $0.43 each). Instructors try the draft themselves; the three styles are tested before release.
- **Class files going live at once.** An answer key uploaded by mistake would reach students straight away. Files go through the draft.
- **Instructor views in the admin console.** It serves two web admins with a different scope. Only its chart components and queries are reused.

## Release dependencies and open items

- [ ] **Privacy Notice update**, in the Phase 1 release: what instructors see, that groups as small as 2 can be identifiable, and (by Phase 3) that class material is used.
- [ ] **Terms of Service update**, before class material ships: instructors confirm they have the right to upload what they add.
- [ ] **Schema to production first.** Each phase's tables and columns are pushed to production before the server code that reads them (`docs/ops/schema-push-before-deploy.md`). New `users` columns are nullable; a missed push breaks every `users` read.
- [ ] **Every reader of `solve_jobs.scenario_id`** (solve history, dispatcher, staleness) is checked against an empty value before Phase 1 ships.
- [ ] **Launch cut-off for the code at login.** The spec fixes how an account created after launch is told apart from an older one.
- [ ] **Class material text limits.** The spec sets the maximum text length and passage count per file.
- [ ] **Concept list for Chapter 3** approved by the owner before Phase 2 starts.
