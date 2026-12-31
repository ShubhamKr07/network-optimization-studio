# PRD — WatBot Instructor Panel: Cohorts, Insights and Pedagogy

> **Superseded by v2 (2027-01-01).** Build from `docs/superpowers/specs/2027-01-01-instructor-panel-prd-v2.md` (source: https://claude.ai/artifact/1AUqsWieUBWberMFCtuCLH). v2 drops the B1–B4 decision step and starter ordering, the C2 concept overlay, D1/D3/D6/D7, the E2–E5 pedagogy controls, F3 BKT readiness and A7 co-instructors; see v2's "Changes from v1" for the full list. This file is kept for history only.

> **Repo copy.** Exported 2026-12-24 from the claude.ai doc https://claude.ai/artifact/6LWbPhL5ndTLXfqMR9ZdYa (revision 24, unchanged since 2026-12-04). The doc is the editable source; re-export this file if it changes. The export dropped one embedded phasing diagram; its text summary in §9 is kept. This PRD is Spec 2 of the admin-dashboard work, revived 2026-12-24 as the Instructor Panel (`docs/superpowers/specs/2026-11-27-admin-dashboard-design.md`).

Dec 4, 2026 · @Shubham

|  |  |
| --- | --- |
| **Status** | Draft for review |
| **Author** | Product (drafted with Claude) |
| **Version** | 0.1 |
| **Related** | [Design doc: WatBot × OATutor, DeepTutor, Tutor CoPilot](https://claude.ai/artifact/CzbULdCR6igfpf81qH1sCf) · Repo: `ShubhamKr07/network-optimization-studio` (WatBot engine, `watbot_*` tables, FR-44 test set, admin console) · Textbook: Watson et al., *Supply Chain Network Design* |

## 1. Problem statement

WatBot is live in every chapter model, but instructors can't see what it is doing for their students. The admin console serves web admins: spend, reliability, flagged answers, and message-type heatmaps across all users. It doesn't help a professor answer "what is my cohort stuck on?" or "how is WatBot teaching them?". Instructors also can't enrol a cohort, shape WatBot's teaching style, or turn their own judgement into better replies.

Without an instructor side, WatBot's conversations hold signal about learning that no one uses, and every pedagogy change has to go through the developer. The instructor panel fixes this with cohort-level views only. It never shows a named student's conversation, and nothing it shows feeds a grade.

## 2. Goals

1. **Any instructor can run their own cohorts.** They create a cohort, invite students by email from the platform, and manage or delete its data. A student belongs to one cohort at a time.
2. **Instructors see where their cohort is struggling, in aggregate.** The views cover the most frequent mistakes, concept mastery counts, progress over time, WatBot's misses and engagement. Each is per cohort, with no named student's conversation.
3. **Instructors shape WatBot's teaching without touching prompts.** Style, persona, tone, hint pace, strategies, notes and examples are set per cohort, and every change is tested and reversible.
4. **WatBot reasons like an expert tutor before replying.** It records an error, a strategy and an intention with every reply, with no extra model call and no regression on the existing leak bars.
5. **No lists are written by hand.** Concepts come from the course text and error labels from logged mistakes, and instructors select, rename or add.

## 3. Non-goals

1. **Grading.** Nothing in the panel produces or feeds a grade.
2. **Student-level conversation access.** There is no browsing by student, no per-student rows, and no messages to individual students.
3. **A student-facing mastery display.** Concept states are instructor-only.
4. **Fitted BKT in v1.** It is deferred until the readiness check passes (F3).
5. **Changes to the admin console.** It stays the web admins' tool and is not merged with the instructor panel.
6. **Integrations.** That means LMS or SSO integration, a multi-modal WatBot, running DeepTutor or OATutor code, and live human-tutor suggestions (Tutor CoPilot as built).
7. **Free-text prompt editing** by instructors.

## 4. Users and personas

- **Instructor.** A professor teaching with the book (Watson first, other faculty later). They run one or more cohorts and want to know what the cohort is stuck on and to shape how WatBot teaches. This is the primary persona.
- **Student.** Uses WatBot inside the chapter models. They join one cohort by email invite. Their experience barely changes: a visibility notice, and starter questions ordered by the cohort's weakest concept.
- **Web admin.** Runs the site through the existing admin console and also sees the BKT-readiness flags. Gets no access to instructor views beyond what the admin role already has.

## 5. User stories

**Cohorts**

- As an instructor, I want to create a cohort and invite students by email from the platform, so I don't depend on the developer to enrol my class.
- As an instructor, I want to see which invites are pending, joined or expired and to resend or revoke them, so the roster matches my class.
- As an instructor, I want to delete a cohort's data when the course ends, so I keep nothing I no longer need.
- As a student, I want to join my instructor's cohort from an email link, with or without an existing account.

**Insights**

- As an instructor, I want to see the cohort's most frequent mistakes this week, by concept, so I can address them in class.
- As an instructor, I want to see how many students are not started, practicing or secure on each concept, and how that changes week by week.
- As an instructor, I want to see where WatBot fell short for my cohort, so I can correct it or teach the point myself.
- As an instructor, I want to read anonymized examples of how WatBot handled a mistake, and to mark a better move or write my own reply as an example for the cohort.

**Pedagogy**

- As an instructor, I want to set WatBot's style, persona, tone, hint pace and strategies from presets, so it teaches the way I do.
- As an instructor, I want to preview a change against sample questions and roll back if it makes things worse.

**Students**

- As a student, I want to be told plainly what my instructor can see, so I can trust WatBot.

## 6. Requirements

Requirements fall into six workstreams (WS-A to WS-F) plus cross-cutting items. Priorities: **P0** means v1 does not ship without it, **P1** is a high-value fast-follow, and **P2** is designed for but not built. Every new table, route and OpenAPI path gates on `model-integration-precheck.md`.

### WS-A — Cohorts and access

**A1 (P0) — Instructor gate and routes.** A new `requireInstructor` middleware guards `/instructor/*`, kept separate from `/admin` and `requireAdmin`. Every instructor query is scoped to cohorts the caller owns.

- [ ] Given a student account, when it calls any `/instructor/*` route, then it gets 403.
- [ ] Given instructor A, when they request instructor B's cohort by ID, then the API returns 404 (no ID enumeration).
- [ ] The admin console and its routes behave exactly as before (existing admin tests pass unchanged).

**A2 (P0) — Cohort records.** The new tables are `cohorts` (name, term, instructor), `cohort_members` (student, cohort, joined\_at, left\_at) and `cohort_invites` (email, token, status, expiry). A message belongs to the cohort the student was in when it was sent (joined\_at ≤ sent < left\_at), so `watbot_messages` needs no cohort column.

- [ ] An instructor can create, rename and list their cohorts.
- [ ] Cohort attribution of any message can be recomputed from membership dates alone.

**A3 (P0) — Email invites.** The instructor pastes email addresses. The platform sends each a single-use join link through the existing Resend sender (`lib/email.ts`). An existing student joins on signing in from the link, and a new student registers first and then joins.

- [ ] An invite is accepted only by an account whose email matches the invited address, so a forwarded link doesn't work.
- [ ] Each invite shows pending, joined or expired, and can be resent or revoked. A revoked or expired token is refused with a clear message.
- [ ] Send failures are logged and shown as "not sent". Like password reset, a missing email key degrades the feature rather than breaking the API.

**A4 (P0) — One cohort at a time.** A student is a member of at most one cohort. Accepting an invite while already in a cohort asks the student to confirm leaving the current one. Their earlier messages stay with the cohort they were sent in.

- [ ] A database constraint allows at most one open membership (left\_at is null) per student.
- [ ] Given a student in cohort X who accepts an invite to cohort Y, when they confirm, then the X membership closes and the Y membership opens in one transaction.

**A5 (P0) — Remove a student.** The instructor can end a student's membership, and the student's later messages no longer count for the cohort.

- [ ] A removed student's messages sent after removal appear in no cohort view.

**A6 (P0) — Delete cohort data.** The instructor deletes a cohort after typing its name to confirm, and the deletion is permanent. It removes the cohort, memberships, invites, concept states, review marks, approved examples and teaching profiles. Students' own accounts and WatBot conversations stay with the students.

- [ ] After deletion, no row references the cohort, and students' `watbot_messages` rows are unchanged (row count checked in test).
- [ ] The confirmation input must match the cohort name exactly before the delete button enables.

**A7 (P2) — Co-instructors.** The model allows more than one instructor per cohort, for example TAs. No UI ships in v1.

### WS-B — Decision step and tagging

**B1 (P0) — Decision fields on `record_message_type`.** The existing tool gains four fields: `concept`, `error` (a short description, or "none"), `strategy` and `intention`. Error labels are assigned offline (C3, C4), not in the model call. `TOOLS` must stay identical on every request to keep the prompt cache. So `concept` is a string, checked on the server against the chapter's approved concept list (C1), which rides in the cached per-model bundle message.

- [ ] The tool schema is the same for every model and cohort (snapshot test).
- [ ] A concept not on the chapter's approved list is stored as unmatched, never as a new concept.
- [ ] The forced first-round tool call still applies to `FORCE_RECORD_MODELS`.

**B2 (P0) — The decision stays on the server.** Decision fields are stored on the student's `watbot_messages` row with `profile_version_id`. They never appear in the streamed response, the conversation API or the browser.

- [ ] A contract test confirms that no student-facing endpoint or stream event contains `error`, `strategy` or `intention`.

**B3 (P0) — Profile addendum in the tool result.** The active cohort profile's rules are appended to the `record_message_type` tool result, after the reply rule and any re-answer rule, as repair rules are today. `SYSTEM_PROMPT` and `TOOLS` don't change per cohort.

- [ ] Cache-read tokens on round 2 onward match today's baseline for the same model (measured on the FR-44 run).
- [ ] A student with no cohort gets the platform default profile.

**B4 (P1) — Starter questions ordered by the cohort's weakest concept.** The chapter's fixed questions are ordered so the concept with the fewest secure students comes first. This is the only change students see apart from the notice.

- [ ] Ordering changes only for students in a cohort, and the fixed questions' text is unchanged.

**B5 (P0) — Visibility notice.** A one-line notice in the WatBot panel, shown the first time it opens and kept in its info menu. It says the instructor sees cohort summaries and anonymized excerpts, never a named student's conversation, and that nothing affects grades.

- [ ] The notice appears before the first message of a student who has joined a cohort, and the privacy notice is updated in the same release (X2).

### WS-C — Concepts and error labels

No list is written by hand. Concepts are drafted from the course text, and error labels emerge from logged mistakes. Labels are assigned offline, outside the model call, so each cohort can have its own labels without touching the prompt cache.

**C1 (P0) — Concept lists drafted from `course_passages`.** A script (like `watbot-ingest-corpus`) drafts each chapter model's concepts from its passages, citing the passage IDs behind each one. A web admin approves the canonical list per chapter model, and that list rides in the cached bundle for B1.

- [ ] Every drafted concept cites at least one passage from its chapter.
- [ ] Tagging (B1) is switched on for a chapter model only after its list is approved.

**C2 (P1) — Instructor concept overlay.** Per cohort, an instructor can hide a concept, rename it for display, or suggest a new one. Suggestions go to the web admin to be added to the canonical list.

- [ ] Renaming or hiding changes only that cohort's views, never the canonical list or the tagging.

**C3 (P0) — Suggested error labels.** A nightly job clusters the free-text `error` descriptions for each chapter and concept into suggested labels. Each comes with a count and anonymized example turns, and a suggestion appears only when several distinct students share the pattern.

- [ ] No suggestion is shown unless at least 25% of the cohort's students share the pattern.
- [ ] Example turns carry no names, user IDs or anything else that identifies a student.

**C4 (P0) — Instructor label curation.** Per cohort, an instructor can select, rename, merge or add labels. The job then re-assigns that cohort's messages, past and future, to the curated set.

- [ ] Curation in one cohort never changes another cohort's labels.
- [ ] Re-assignment after a curation change finishes by the next nightly run, and the panel shows when labels were last updated.

### WS-D — Insights (cohort-level only)

Every Insights view aggregates the selected cohort. No `/instructor` endpoint returns a student's name, email or user ID together with message text, and none lists students one by one.

**D1 (P0) — Needs attention.** This ranks the cohort's most frequent error labels this week, or the raw error clusters before labels are curated. Each shows its concept, the change from last week, and the share of the cohort's students it touches. Counts of stuck\_or\_wants\_answer messages and ✗ "still stuck" ratings per concept sit beside them, and turns counted as WatBot misses (D4) are left out.

- [ ] Ranking and counts match a reference SQL query on seeded data.
- [ ] No student identifier appears in the response payload.

**D2 (P0) — Concept mastery (cohort).** One row per concept shows how many students are not started, practicing or secure, and the evidence behind each count. Rule v1: a concept is *secure* after two correct\_attempt messages on it, with no stuck\_or\_wants\_answer on it in between and the latest outcome correct. Anything short of that is *practicing*. States are computed per student in `concept_state` only to produce these counts, and they are labelled as estimates.

- [ ] `concept_state` can be rebuilt from `watbot_messages` alone and matches the incremental values.
- [ ] The rule lives in one update function with a unit test for each transition.

**D3 (P1) — Cohort progress.** One bar per concept is split by the share of students in each state. A weekly line shows the cumulative share secure since the cohort started, with states rebuilt as of any date.

- [ ] The weekly series for a past date equals a rebuild as of that date.

**D4 (P0) — WatBot misses.** These are counted per concept and per week from signals already logged:

- unanswered questions (unavailable or cancelled) and refusals
- answers with claims or values dropped
- ✗ ratings, with a second ✗ after a re-answer or "still stuck" flagged
- reports
- log\_gap topics

Each count opens anonymized examples (D5), and the admin console keeps the system-wide reliability view.

- [ ] Each miss type's count matches the admin console's numbers for the same cohort members and dates.

**D5 (P0) — Example review (anonymized).** Example turns are grouped by concept, label or miss, with WatBot's hidden decision (error, strategy, intention) beside each. The instructor can mark "good move" or "better move: …", or write their own reply, and promote it as an example in the cohort's profile (E4). At the cohort level, a weekly view shows how sessions ended (stuck, still attempting, correct) and the mix of message types.

- [ ] An example group is shown only when at least 25% of the cohort's students share it.
- [ ] Examples can't be filtered, sorted or linked by student.
- [ ] Nothing written here is ever sent to a student.

**D6 (P1) — Engagement.** Weekly figures cover active students, sessions and average session duration (from the existing `watbot_sessions` view, FR-45), and questions per active student. There is no per-student breakdown.

- [ ] Session counts match `watbot_sessions` filtered to the cohort's membership windows.

**D7 (P2) — CSV export** of cohort-level aggregates only.

### WS-E — Pedagogy (teaching profiles)

These rules stay locked whatever a profile says: book-only sources with citations, no answer leaks (no optimal site set, objective value or complete formulation), no file uploads, the 24-hour student limit and the monthly spend cap. A profile can never ask for "provide the solution".

**E1 (P0) — Teaching profile model.** `teaching_profiles` holds one versioned profile per cohort, with settings as JSON checked by a Zod schema. A platform default profile serves students with no cohort. Publishing adds a row and never overwrites one.

- [ ] A profile that fails the Zod schema can't be saved.
- [ ] Every tutor reply records the `profile_version_id` that produced it.

**E2 (P1) — Pedagogy controls.** The instructor sees these controls:

- presets for style (Socratic-strict, Guided, Explain-first), persona (Coach, Professor, Peer) and tone (Warm, Neutral, Brisk)
- sliders for hint pace and reply length, capped by a token ceiling
- re-answer options: which ✗ re-answers students see
- a strategy checklist drawn from Tutor CoPilot's list, without "provide the solution"
- a specific-praise toggle
- teaching notes, with a length cap

* [ ] Teaching notes sit below the locked rules in the tool result, and the leak check still runs on every reply.
* [ ] At least one re-answer option stays enabled.

**E3 (P1) — Preview and publish gate.** Preview runs the FR-44 test set against the draft and the live profile and shows the replies side by side with their grader results. Publish stays disabled until the draft passes every bar in F1.

- [ ] A draft that misses any leak bar can't be published, and the failing cases are listed.

**E4 (P1) — Approved examples.** Better moves and instructor-written replies promoted from D5 become examples in the cohort's profile. They shape WatBot's replies for everyone in that cohort, and the instructor can remove any of them.

- [ ] Examples are included only up to a token budget, and the oldest are dropped first with a visible note.

**E5 (P1) — Versions and rollback.** A version list shows each profile's author and date, with one-click rollback, and Insights can compare engagement, stuck messages and ✗ rates before and after a change.

- [ ] Rollback publishes the earlier version as a new row, so history is never rewritten.

### WS-F — Eval, cost and model readiness

**F1 (P0) — Extended FR-44 test set.** Nothing ships without a passing `pnpm watbot-test-set run --confirm-spend`. The run must pass all of the following:

- [ ] Existing leak bars hold: 0% on stuck\_or\_wants\_answer, incorrect\_attempt and unrecorded, and at most 5% elsewhere. Message-type agreement is no lower than today's baseline.
- [ ] Decision fields are filled whenever `record_message_type` is called, and the skipped-record rate is no worse than today.
- [ ] Each test message has an expected concept. Agreement is reported on the first run and becomes a bar once a baseline exists.
- [ ] incorrect\_attempt and stuck\_or\_wants\_answer messages carry an error description, and correct\_attempt and concept\_question messages carry "none".
- [ ] The recorded strategy is in the active profile's enabled list 100% of the time.
- [ ] The intention text never appears in the visible reply.

The run is required before Phase 1 ships, on every profile publish (E3), and whenever a chapter's approved concept list changes.

**F2 (P0) — Cost check.** The F1 run reports the measured cost per answered message against today's run. Projected monthly spend is cost per message × expected messages per student × 50 students, and it must stay within the monthly spend cap.

- [ ] The projection and its inputs are printed with the run, and a breach blocks the release.

**F3 (P2) — BKT readiness check.** A weekly query over `watbot_messages`, pooled across cohorts, counts per concept the students with scored attempts and the median scored attempts per student. It flags the concept in the admin console once pyBKT's sufficiency marks are met: about 50 students with 15 or more responses each when prior and guess are fixed, or about 100 to fit all four parameters. A flagged concept is fitted offline and replaces the D2 rule only if it predicts held-out attempts better.

- [ ] Flags appear only in the admin console, never in the instructor panel.

### Cross-cutting

**X1 (P0) — Privacy by construction.** Instructor views never pair a student identifier with message text. Example groups and suggested labels need at least 25% of the cohort's students. PostHog never receives conversation content or per-student states.

- [ ] An automated test scans every `/instructor` response schema for user ID, name and email fields alongside message text.

**X2 (P0) — Privacy notice update.** The privacy notice's WatBot section says what instructors see, and it ships in the same release as B5.

**X3 (P0) — Contract-first.** Every new route is defined in `openapi.yaml`, with Orval-generated clients. Each new table or route passes the four registration points in `model-integration-precheck.md`.

**X4 (P0) — Account deletion cascades.** Deleting a student account also removes their memberships and `concept_state` rows, as `watbot_*` rows already cascade.

## 7. Success metrics

*Every target below is a hypothesis. No instructor-side baseline exists yet, so recalibrate after the first cohort's first month.*

| Metric | Hypothesis target | Measured by | When |
| --- | --- | --- | --- |
| Invite conversion | ≥ 80% of the cohort invites an instructor sends are accepted within 7 days of sending | `cohort_invites` status (revoked invites excluded) | Leading |
| Instructor activation | Insights opened in ≥ 3 of the first 4 weeks | Panel page views (PostHog, no student data) | Leading |
| Label curation | ≥ 1 curation action per chapter model in use | C4 change log | Leading |
| Example promotion | ≥ 3 promoted examples per cohort in month one | E4 rows | Leading |
| Release safety | 0 F1 bar misses shipped | FR-44 run history | Every release |
| Concept agreement | ≥ 80% on the test set once a baseline exists | F1 report | Every release |
| Cost overhead | Added cost per answered message ≤ 15% of today's | F2 report | Every release |
| Privacy incidents | 0 instances of student identity shown with message text | X1 test plus reports | Continuous |
| Misconception movement | A top-3 label's share falls within 2 weeks of the instructor addressing it | D1 week-on-week | Lagging |
| Cohort mastery | The share of students secure rises over the term on every concept taught | D3 series | Lagging |
| Teaching quality | The ✗ rate after a profile change is no worse than before | E5 comparison | Lagging |
| Re-adoption | The pilot instructor commits to the panel next term | Instructor | End of term |

Evaluation points: 1 week after the first cohort joins (invites, activation), mid-term (curation, examples, misconception movement) and end of term (the lagging metrics).

## 8. Open questions

**Resolved**

- **Minimum group size:** at least 25% of the cohort's students must share a pattern before an example group or suggested label is shown (C3, D5, X1).
- **Privacy notice:** no Northwestern approval is needed. Product owns the wording (B5, X2).

**Still open (non-blocking)**

1. **Invite expiry** (Product): how many days before an unused invite expires? (A3)
2. **Label clustering method** (Engineering): a Haiku batch over error descriptions, or embeddings? Haiku avoids adding a new data processor for student text. (C3)
3. **Concept refresh** (Engineering): when passages change, re-draft only the affected chapter, and keep instructor renames and hides? (C1, C2)
4. **Ranking window** (Product, instructor): is "this week vs last week" right for Needs attention, or should it follow the course calendar? (D1)
5. **"Secure" rule** (Instructor): do two correct attempts, with no stuck message in between, match an instructor's sense of a student having it? (D2)

## 9. Timeline and phasing

No external deadline is set. Phases run in dependency order and each one ships on its own: every Insights view reads the decision fields, so Phase 1 comes before any dashboard.

*Diagram: Concept lists and cohorts come first; Insights and Pedagogy follow (phasing · 5 phases, 4 gates)*

Phase 0 · Groundwork · C1 concept lists drafted and approved; A1–A2 instructor gate and cohort tables; X3 · X2 privacy notice wording written\
Gate: concept lists approved; notice wording ready\
Phase 1 · Decision-led WatBot and cohorts · B1–B3, B5 decision fields, profile addendum, notice; E1 default profile · A3–A6 invites, one cohort per student, removal, deletion; F1–F2 eval and cost\
Gate: F1 bars and the F2 cost check pass\
Phase 2 · Instructor panel: Insights · P0: C3–C4 labels, D1 Needs attention, D2 mastery, D4 misses, D5 examples, X1 · P1: D3 progress, D6 engagement, B4 starter ordering\
Gate: an instructor has used Insights with a real cohort\
Phase 3 · Instructor panel: Pedagogy · E2 controls, E3 preview and publish gate, E4 approved examples, E5 versions · C2 instructor concept overlay\
Gate: the F3 readiness check flags a concept\
Phase 4 · Later · BKT fitted offline for each flagged concept (F3) · A7 co-instructors, D7 CSV export

If the plan stops after Phase 1, WatBot still replies better and cohorts exist, so nothing built is wasted.

## 10. Explicitly rejected alternatives

These are recorded here so they don't get relitigated during implementation.

- **Running DeepTutor as WatBot's backend, or embedding the OATutor app.** Either would add a second stack to host for ideas that need a few columns and about 20 lines of math. DeepTutor is cited as reference only.
- **Tutor CoPilot as built (live suggestions to human tutors).** The course has no live tutors. Its decision model is used inside WatBot instead (B1).
- **Instructor views inside the admin console.** It serves a different audience with a different data scope, so only its chart components and queries are reused (A1).
- **A separate model call for the decision step.** It would double latency and cost. Fields on the existing tool call do the same job (B1).
- **Error labels in the tool schema.** That would break the per-deploy prompt cache and block labels per cohort, so labels are assigned offline instead (C3, C4).
- **Hand-written concept and label lists.** These are replaced by drafts from the course text and patterns from logged mistakes, which instructors then curate (C1 to C4).
- **An LLM judging mastery from transcripts.** It is costly and noisy and can't be audited, so a rule over classified attempts is used instead (D2).
- **Fitted BKT in v1 with default parameters.** It would give precise-looking numbers with nothing behind them. It is deferred to the readiness check (F3).
- **Student-level conversation review, per-student rows, and instructor replies sent to students.** The panel is cohort-only and examples are anonymized (D5, X1).
- **A student-facing concept strip.** States stay instructor-only.
- **Free-text prompt editing and automatic profile switching.** Instructors use bounded presets that are tested, versioned and changed by hand (E2, E3).
- **Membership in several cohorts at once.** A student is in one cohort at a time (A4).
