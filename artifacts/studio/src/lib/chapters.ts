export type StudioModelType = "p-median-us" | "transport-coal" | "p-median-brazil" | "two-echelon-gold-au" | "two-echelon-jade-us" | "max-coverage-us" | "delivery-teaching-us" | "super-model";

export interface Chapter {
  path: string;
  modelId: StudioModelType;
  chapter: string;
  title: string;
  description: string;
  hiddenFromLanding?: boolean;
  /** Unit of this chapter's customer/station demand and plant capacity, shown in column headers (DU-2.3). */
  demandUnit: "tons" | "units";
  /**
   * ch4-lock — the chapter still appears on Landing but is greyed out,
   * labelled "locked", and not clickable (its Recent-Solves rows lose their
   * link too, so the lock can't be sidestepped from the history list).
   *
   * Deliberately DISTINCT from `hiddenFromLanding`: hidden means "don't
   * advertise this yet", locked means "advertise it as deliberately
   * unavailable". A hidden chapter shows nothing; a locked one shows a
   * closed door.
   *
   * SCOPE, stated plainly: this is a Landing-surface affordance only. The
   * chapter's route stays registered in App.tsx, so a direct URL or a
   * bookmarked deep link still opens the Workspace. Making the lock
   * enforceable needs a route guard (and, to be real, a server-side rule) —
   * not built here.
   */
  locked?: boolean;
  /** SCN v0.3 route cutover flag (DD-4): when true, App.tsx renders the new
   * tabbed Workspace page instead of Studio for this chapter's route. Set
   * per-chapter as each model's Workspace tab content lands (A5.1-A5.3
   * fast-follow flips other chapters); false/absent chapters keep Studio
   * unchanged until then. */
  workspace?: boolean;
  /** Studio header bar's compact title, e.g. "AL's Athletics · Model Lab". */
  labHeaderTitle: string;
  /** Studio header bar's mono subtitle line, e.g. "Ch 3 · p-median · facility location". */
  labHeaderSubtitle: string;
  /**
   * MPR-5 (F31) — the empty-state a student sees before the first scenario: a headline, one paragraph naming the
   * dataset (counts measured from solvers/<model>/dataset), and three numbered [title, detail] steps. Optional: a
   * chapter without it gets the shared generic copy.
   */
  firstRun?: { headline: string; body: string; steps: [string, string][] };
}

export const CHAPTERS: Chapter[] = [
  {
    path: "/chapter-3",
    modelId: "p-median-us",
    demandUnit: "units",
    chapter: "Chapter 3",
    title: "AL's Athletics",
    description: "Facility-location: choose which warehouses to open to minimize weighted distance to customers.",
    workspace: true,
    labHeaderTitle: "AL's Athletics · Model Lab",
    labHeaderSubtitle: "Ch 3 · p-median · facility location",
    firstRun: {
      headline: "Choose where AL's Athletics should keep its warehouses",
      body: "The dataset has 26 candidate warehouses and 200 customer cities with their demand. You pick how many warehouses to open (P) and the solver finds the set that minimizes demand-weighted distance.",
      steps: [
        ["Create a scenario", "It starts from the full textbook dataset."],
        ["Set P", "Open Optimization parameters and choose how many warehouses to open."],
        ["Run the optimizer", "Then read the result map and Solution summary."],
      ],
    },
  },
  {
    path: "/chapter-4",
    modelId: "max-coverage-us",
    demandUnit: "units",
    chapter: "Chapter 4",
    title: "AL's Athletics — Max Coverage",
    description: "Service-level facility location across the United States: open warehouses to maximize the demand served within a target service distance.",
    workspace: true,
    hiddenFromLanding: false,
    labHeaderTitle: "AL's Athletics · Max Coverage Lab",
    labHeaderSubtitle: "Ch 4 · service coverage · US warehouses → customers",
    firstRun: {
      headline: "Serve as much demand as you can within a target distance",
      body: "The dataset has 26 candidate warehouses and 200 customer cities. You set the service distance and how many warehouses to open, and the solver maximizes the demand covered.",
      steps: [
        ["Create a scenario", "It starts from the full textbook dataset."],
        ["Set the objective and P", "Open Optimization parameters and choose the service distance and how many warehouses to open."],
        ["Run the optimizer", "Then read the coverage on the result map and Service levels."],
      ],
    },
  },
  {
    path: "/chapter-5/transport",
    modelId: "transport-coal",
    demandUnit: "tons",
    chapter: "Chapter 5",
    title: "Coal Transport LP",
    description: "Transportation LP: route coal from mines to power stations at minimum cost.",
    hiddenFromLanding: true,
    workspace: true,
    labHeaderTitle: "Coal Transport LP · Model Lab",
    labHeaderSubtitle: "Ch 5 · transport LP · coal mines → power stations",
    firstRun: {
      headline: "Ship coal from mines to power stations at the lowest cost",
      body: "The dataset has 4 coal mines with capacities and 15 power stations with demand. The solver chooses how many tons each mine ships to each station.",
      steps: [
        ["Create a scenario", "It starts from the textbook mines, stations and lane costs."],
        ["Review capacities and costs", "Check the Mines, Stations and Lane costs tabs; change any value you want to test."],
        ["Run the optimizer", "Then read the flows and total cost in the results."],
      ],
    },
  },
  {
    path: "/chapter-5/brazil",
    modelId: "p-median-brazil",
    demandUnit: "units",
    chapter: "Chapter 5",
    title: "Brazil Capacity — Capacitated P-Median",
    description: "Capacitated facility location: open warehouses under per-site capacity limits.",
    hiddenFromLanding: true,
    workspace: true,
    labHeaderTitle: "Brazil Capacity · Model Lab",
    labHeaderSubtitle: "Ch 5 · capacitated p-median · Brazil",
    firstRun: {
      headline: "Open Brazilian warehouses without exceeding their capacity",
      body: "The dataset has 25 candidate warehouses and 25 state regions with demand. You set P and a capacity rule, and the solver finds the cheapest feasible network.",
      steps: [
        ["Create a scenario", "It starts from the full dataset."],
        ["Set P and capacity", "Open Optimization parameters and choose how many warehouses to open and their capacity limit."],
        ["Run the optimizer", "Then check which warehouses opened and how full they are."],
      ],
    },
  },
  {
    path: "/chapter-5/delivery",
    modelId: "delivery-teaching-us",
    demandUnit: "units",
    chapter: "Chapter 5",
    title: "Network Design Fundamentals",
    description: "Facility location driven by a cost table: open three DCs to minimise delivery cost, then watch the network change when long lanes are repriced.",
    workspace: true,
    labHeaderTitle: "Network Design Fundamentals · Model Lab",
    labHeaderSubtitle: "Ch 5 · p-median · cost table vs distance table",
    firstRun: {
      headline: "Pick the delivery centers that cost the least to serve",
      body: "The dataset has 33 candidate distribution centers and 313 customers, with a delivery cost for each lane. You choose how many DCs to open and the solver minimizes total delivery cost.",
      steps: [
        ["Create a scenario", "It starts from the textbook cost table."],
        ["Set P", "Open Optimization parameters and choose how many DCs to open."],
        ["Run the optimizer", "Then reprice long lanes in Delivery costs and run it again to compare."],
      ],
    },
  },
  {
    path: "/chapter-9/jade",
    modelId: "two-echelon-jade-us",
    demandUnit: "tons",
    chapter: "Chapter 9",
    title: "JADE Network — Multi-Product Two-Echelon",
    description: "Multi-product two-echelon facility location: choose which warehouses to open so plants can ship several distinct products through them to customers at minimum cost.",
    workspace: true,
    labHeaderTitle: "JADE Network · Model Lab",
    labHeaderSubtitle: "Ch 9 · two-echelon multi-product · plants → warehouses → customers",
    firstRun: {
      headline: "Design a two-stage network for four products",
      body: "The dataset has 4 plants, 25 candidate warehouses, 100 customers and 4 products. You set how many warehouses to open (P) and the solver routes every product from plant to warehouse to customer at minimum cost.",
      steps: [
        ["Create a scenario", "It starts from the textbook network."],
        ["Set P and the distance bands", "Open Optimization parameters and choose how many warehouses to open."],
        ["Run the optimizer", "Then compare products and bands in the results."],
      ],
    },
  },
  {
    path: "/chapter-10/gold-refinery",
    modelId: "two-echelon-gold-au",
    demandUnit: "units",
    chapter: "Chapter 10",
    title: "Gold Refinery Siting — Two-Echelon",
    description: "Two-echelon facility location: site a refinery between a gold mine and ten customers, and watch the choice flip as the bill-of-materials ratio changes.",
    workspace: true,
    labHeaderTitle: "Gold Refinery Siting · Model Lab",
    labHeaderSubtitle: "Ch 10 · two-echelon LP · mine → refinery → customer",
    firstRun: {
      headline: "Site a refinery between a gold mine and its customers",
      body: "The dataset has 1 gold mine, 2 candidate refineries and 10 customers. The solver picks the refinery that minimizes total cost, and the answer can flip as you change the bill-of-materials ratio.",
      steps: [
        ["Create a scenario", "It starts from the textbook mine, refineries and customers."],
        ["Set the bill-of-materials ratio", "Open Optimization parameters and choose the ratio."],
        ["Run the optimizer", "Then change the ratio and run it again to see whether the choice flips."],
      ],
    },
  },
  {
    path: "/super-model",
    modelId: "super-model",
    demandUnit: "units",
    chapter: "Super Model",
    title: "Super Model — Import Your Network",
    description: "Import your own plants, warehouses, customers, products and demand, set plant capacities and per-unit costs, and choose which warehouses to open at minimum total cost.",
    workspace: true,
    labHeaderTitle: "Super Model · Model Lab",
    labHeaderSubtitle: "Import-driven · multi-product · plants → warehouses → customers",
    firstRun: {
      headline: "Bring your own network",
      body: "The Super Model starts empty: import your plants, warehouses, customers, products and demand, or start from the sample network. The solver then chooses which warehouses to open at minimum total cost.",
      steps: [
        ["Import your network", "Start from the sample network or import a file."],
        ["Set capacities and costs", "Check plant capacities and per-unit costs on the input tabs."],
        ["Run the optimizer", "Then read the flows and total cost in the results."],
      ],
    },
  },
];

export function chapterForModelId(modelId: string | undefined): Chapter | undefined {
  return CHAPTERS.find((c) => c.modelId === modelId);
}

export function chapterPathForModelId(modelId: string | undefined): string | undefined {
  return CHAPTERS.find((c) => c.modelId === modelId)?.path;
}

export function demandHeader(unit: Chapter["demandUnit"], base = "Demand"): string {
  return `${base} (${unit})`;
}
