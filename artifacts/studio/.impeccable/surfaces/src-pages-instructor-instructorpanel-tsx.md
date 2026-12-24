---
version: 1
slug: "src-pages-instructor-instructorpanel-tsx"
primary_target: "src/pages/instructor/InstructorPanel.tsx"
related_targets: []
---

# Instructor panel (/instructor)

Mode: Operate. Audience: an instructor teaching with the book (Prof. Watson first), weekly, on a laptop, before class. Job: see what the cohort is stuck on, shape how WatBot teaches, run the roster. Source: PRD "WatBot Instructor Panel: Cohorts, Insights and Pedagogy" v0.1 (2026-12-04), repo copy `docs/superpowers/specs/2026-12-04-instructor-panel-prd.md`. Prototype: `docs/superpowers/specs/assets/2026-12-04-instructor-panel-prototype.html`. Constraints: cohort-level only, never a named student with message text; 25% minimum group; nothing feeds a grade; locked pedagogy rules shown, never editable.

## Direction contract

THESIS: A teaching notebook for one cohort, not a metrics console. It opens on the cohort's mistakes in the instructor's own words, ranked, each one a doorway to anonymized examples. It refuses the KPI-tile wall the admin console uses.

OWN-WORLD: The studio's olive-and-serif world, inherited from the shipped admin dashboard: IBM Plex Sans for UI and data, Source Serif 4 only for page titles, olive (#608028 light, #94B847 dark) for actions, selection and "secure", a cool second neutral for the left rail, amber only for warnings. Hairline cards, tabular numerals, three-state mastery ramp (zero / olive-light / olive-ink).

STORY: The instructor sees the top mistakes this week and how many of the class they touch, opens one to read how WatBot handled it, marks a better move or promotes their own reply, then adjusts the cohort's teaching profile and previews it against the test set before publishing.

FIRST VIEWPORT: Left rail (cohort switcher, sections, student-side previews). Main: serif cohort title with a one-line scope (week, active students, labels updated time), a privacy line, then "Needs attention" as a full-width ranked list with share-of-cohort bars; mastery and misses below the fold. Primary action: open a mistake's examples.

FORM: Left-sidebar app shell (user-locked, answer: "Left sidebar"). seed: none (pinned) "Left sidebar"

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
