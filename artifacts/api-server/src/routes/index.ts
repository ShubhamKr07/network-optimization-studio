import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import datasetRouter from "./dataset.js";
import modelsRouter from "./models.js";
import referenceDistancesRouter from "./referenceDistances.js";
import referenceCostsRouter from "./referenceCosts.js";
import superNetworkRouter from "./superNetwork.js";
import scenariosRouter from "./scenarios.js";
import solveHistoryRouter from "./solveHistory.js";
import landingSummaryRouter from "./landingSummary.js";
import authRouter from "./auth.js";
import adminRouter from "./admin.js";
import instructorRouter from "./instructor.js";
import emailCodesRouter from "./emailCodes.js";
import cohortJoinRouter from "./cohortJoin.js";
// Chen-bands-units bundle, Part G / T9 — field-scoped distance-bands PATCH.
// This repo's actual mounting convention is "every router registers here",
// not directly in app.ts (app.ts mounts ONE combined router at /api) — the
// task brief said "mount it in app.ts"; the smallest correct fix per hard
// rule #8 is to follow the established pattern instead.
import distanceBandsRouter from "./distanceBands.js";
// COSM-4 — POST /api/feedback. Registered here, not in app.ts, for the same
// reason as above. It belongs in the auth-required group (after
// landingSummary, before scenarios) because it calls `router.use(requireAuth)`
// exactly like its neighbours, so any router placed after it must already
// require auth — which, from solveHistory onward, they all do.
import feedbackRouter from "./feedback.js";
import watbotRouter from "./watbot.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
// ADM (spec §3.2) — must sit right after authRouter: every router below mounts
// requireAuth path-lessly and would answer an admin path with 401, not 404.
router.use(adminRouter);
// IPD1.9 -- right after adminRouter for the same reason: the gate must answer 404 before any path-less requireAuth router can answer 401.
router.use(instructorRouter);
router.use(emailCodesRouter);
// IPD1.10 -- after emailCodesRouter: its join/invite routes carry requireAuth inline, like that router's.
router.use(cohortJoinRouter);
router.use(datasetRouter);
router.use(modelsRouter);
router.use(referenceDistancesRouter);
router.use(referenceCostsRouter);
router.use(solveHistoryRouter);
router.use(landingSummaryRouter);
router.use(feedbackRouter);
router.use(watbotRouter);
router.use(distanceBandsRouter);
router.use(superNetworkRouter);
router.use(scenariosRouter);

export default router;
