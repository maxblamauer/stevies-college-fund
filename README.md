# Stevies College Fund

A household spending tracker. Upload credit card statements (PDF), and it pulls out the transactions,
categorizes them, and shows where the money goes: by category, merchant, month and day, against
budgets, fixed expenses and income.

- **App:** React + TypeScript + Vite, deployed to GitHub Pages
- **Data and sign-in:** Firebase (Firestore and Google sign-in), shared per household
- **Claude:** two Cloud Functions in `functions/` use Claude Haiku to learn a new card's statement
  layout and categorize its merchants (`generateMappings`), and to read transactions from a
  screenshot (`extractScreenshot`)

## Run it locally

```sh
npm install
npm run dev        # http://localhost:5173
```

The app talks to the real Firebase project (`spending-tracker-f1ea5`), so you sign in with Google and
see your household's real data.

## Checks

```sh
npm test           # unit tests (Vitest): statement parsing, categories, fixed expenses, dates
npm run lint
npm run build      # type-checks, then builds to dist/
```

Tests live next to the code they cover (`src/lib/*.test.ts`). The parser tests use made-up statement
text; never commit real statements (`*.pdf` is git-ignored).

## Deploy

**The app** deploys itself: every push to `main` runs lint, tests and the build in GitHub Actions
(`.github/workflows/deploy.yml`) and publishes to GitHub Pages at `/stevies-college-fund/`. Work on a
branch and merge when it's ready.

**Cloud Functions** are deployed by hand:

```sh
cd functions
npm install
npm run build
firebase deploy --only functions
```

They need the Anthropic API key as a Firebase secret (set once, or again to change it):

```sh
firebase functions:secrets:set ANTHROPIC_API_KEY
```

They only serve the households listed in `ALLOWED_HOUSEHOLD_IDS` (anyone with a Google account can sign
in, so this is what keeps strangers off your Anthropic credits). The first deploy asks for it: paste
your household's ID from the Firestore console (`households/`). Firebase saves it in
`functions/.env.spending-tracker-f1ea5`, which is git-ignored; edit that file to change it.

**Firestore security rules** (`firestore.rules`) are also deployed by hand:

```sh
firebase deploy --only firestore:rules
```

## How the data is organized

Everything belongs to a household: `households/{id}/…` holds `statements`, `transactions`,
`categoryMappings`, `cardProfiles`, `fixedExpenses`, `incomeSources`, `budgetGoals` and `members`.
Each person's `users/{uid}` points at their household. Only members can read or change a household's
data, and joining needs the household's invite code (see `firestore.rules`). Creating new households
is switched off in the rules, so people can only join yours. The Cloud Functions check membership
and the household allowlist, since they spend your Anthropic credits.

## Where things are

| Path | What it does |
| --- | --- |
| `src/lib/parser.ts` | Reads statement text: BMO, other banks, and cards with a saved layout (card profile) |
| `src/lib/categorize.ts` | Picks a category: saved merchant rules first, then keywords |
| `src/lib/fixedExpenses.ts`, `src/components/views/data.ts` | Fixed expenses and income, including past amounts |
| `src/lib/statementYear.ts`, `statementPeriod.ts` | Which year a statement counts in, and billing periods that cross New Year |
| `src/lib/batchWrites.ts` | Firestore writes in batches of 500 (Firestore's limit) |
| `functions/src/categories.ts` | Categories offered to Claude; a test keeps it in step with `src/types/index.ts` |
