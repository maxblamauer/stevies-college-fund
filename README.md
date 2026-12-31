# Stevies College Fund

A household spending tracker. Upload credit card statements (PDF), and it pulls out the transactions,
categorizes them, and shows where the money goes: by category, merchant, month and day, against
budgets, fixed expenses and income.

- **App:** React + TypeScript + Vite, deployed to GitHub Pages
- **Data and sign-in:** Firebase (Firestore and Google sign-in), shared per household
- **Claude:** Cloud Functions in `functions/` use Claude Haiku to learn a new card's statement
  layout and categorize its merchants (`generateMappings`), to read a statement when the app's own
  reading doesn't add up (`readStatement`), to read transactions from a screenshot
  (`extractScreenshot`), and to read paystubs (`readPaystub`)
- **Email:** card alerts forwarded from Gmail (`ingestAlert`) and a daily job that sends the
  household's emails (`monthlySummaries`)

The look (colours, type, buttons, charts) follows the style guide at
https://github.com/maxblamauer/stevie-style.

## Run it locally

```sh
npm install
npm run dev        # http://localhost:5173
```

The app talks to the real Firebase project (`spending-tracker-f1ea5`), so you sign in with Google and
see your household's real data.

To look at the screens without your real data, `npm run demo` (http://localhost:5174) runs the app on a
made-up household, with Firebase swapped for in-memory stand-ins (`demo/`). Changes there are forgotten
on reload, and the Claude features don't work.

## Checks

```sh
npm test           # unit tests (Vitest): statement parsing, categories, fixed expenses, dates
npm run lint
npm run build      # type-checks, then builds to dist/
npm run unused     # files, exports and packages nothing uses (knip, set up in knip.json)
```

Tests live next to the code they cover: `parser.ts` is tested by `parser.test.ts`. A test of one part of
a big file adds the part (`data.recurring.test.ts`); a test that keeps a copy in `functions/` in step with
the app ends in `.sync.test.ts`. The parser tests use made-up statement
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

**Firestore security rules** (`firestore.rules`) are also deployed by hand:

```sh
firebase deploy --only firestore:rules
```

## Who has access

Anyone with a Google account can sign in, so access is decided by one Firestore document,
`config/access`, which you edit in the Firebase console (Firestore Database › `config` › `access`). The
app itself can't read or change it.

| Field | What it allows |
| --- | --- |
| `householdCreators` | Google emails (lowercase) that may create a new household. Everyone else can only join one with its invite code. |
| `claudeHouseholds` | Household IDs whose members may use the Claude features (statement setup, screenshots). |

If the document is missing, nobody can create a household or use Claude.

The rules are tested in the Firestore emulator (needs Java 21 and the Firebase CLI; GitHub runs these
on every push too):

```sh
npm run test:rules
```

## Emails

Settings › Emails is where each person picks the emails they get. Every morning at 9:00 (Toronto) the
`monthlySummaries` function sends whatever is due: the monthly summary (once the newest month's
statements have settled for two days; `summaryLastSent` on the household records the month), reminders
before a statement closes, the year in review, and the other notices. Each email has a preview and a
"Send me a test" in Settings.

It sends from a Gmail account with an app password. Set both once before deploying the functions:

```sh
firebase functions:secrets:set MAIL_USER          # the Gmail address it sends from
firebase functions:secrets:set MAIL_APP_PASSWORD  # Google Account › Security › App passwords (needs 2-Step Verification)
```

## Paystubs

Settings › Income › Upload paystub: pick the person, say how often they're paid, and upload the PDF (or a
picture). Claude reads it (the file isn't kept), you check the amounts, and they're saved on that person's
income (`incomeSources/{id}.paystubs`, with changes in `.changes`), so only the household sees them. From the first paystub's month
on, income is the paycheques paid each month, worked out in `functions/src/payroll.ts`: CPP, CPP2 and EI
stop at the year's maximum and start again in January, and income tax follows the CRA payroll formula
(federal and Ontario), set to match what the paystub withheld. A newer paystub (a raise, a new job)
takes over from its own pay date.

**Record a change** on a person's income adds a raise, a new job, or a job ending (laid off, quit, leave,
with severance and EI benefits) to their pay history, from its date on. Months before it keep what was
earned then; a future date is a plan. A raise keeps counting CPP and EI at the same employer; a new job
starts them again. Typing a new monthly amount asks whether it changed from a month on (the old amount
stays for earlier months) or was entered wrong. Removing a history entry is for fixing mistakes.

**Each November**, when the CRA publishes next year's rates, add the year to `PAYROLL_YEARS` in
`functions/src/payroll.ts` (CPP and EI limits, federal and Ontario brackets and credits). Until then the
nearest year's rates are used.

## How the data is organized

Everything belongs to a household: `households/{id}/…` holds `statements`, `transactions`,
`categoryMappings`, `cardProfiles`, `fixedExpenses`, `incomeSources`, `budgetGoals` and `members`.
Each person's `users/{uid}` points at their household. Only members can read or change a household's
data, and joining needs the household's invite code (see `firestore.rules`). Only approved emails can
create a household, and only approved households can use the Claude functions (see Who has access).

## How the code is organized

```
src/
  App.tsx, main.tsx     the app shell: sign-in, tabs, the header
  features/            one folder per part of the app; a screen and everything only it uses
    dashboard/         Overview, Year in review, and views/ (Trends, Cash flow, Calendar, the charts)
    transactions/      the Transactions list and its sheets (review, add, edit, notes and tags)
    statements/        the Statements page and checking a statement again
    settings/          SettingsPage and one file per group (HouseholdSettings, CardsSettings…)
    onboarding/        sign-in, making or joining a household, the first card
  components/          pieces used by more than one feature
    ui/                the building blocks the style guide describes (Modal, SectionHead, StatCard…)
  hooks/               React hooks and contexts (useTheme, useBlurAmounts, useMediaQuery, useToReview)
  lib/                 plain logic with no React: parsing, categories, dates, money; most of the tests
  styles/              app-wide CSS, in four files loaded in order (see styles/index.css)
  types/               the shapes of the data in Firestore
functions/src/         Cloud Functions: Claude reading, emails, purchase alerts
demo/                  `npm run demo`: the app on made-up data with Firebase faked
```

Names:

- **Files are named after what they export.** A component file is `PascalCase.tsx` (`StatCard.tsx`); a
  hook is `useThing.ts`; logic is `camelCase.ts` (`statementPeriod.ts`).
- **A screen ends in `Page`** (`SettingsPage`, `StatementsPage`); a settings group ends in `Settings`.
- **Code goes in the narrowest folder that holds every user.** Used by one feature: inside it. Used by
  two: `components/`, `hooks/` or `lib/`. A feature never imports from another feature's folder.
- **CSS classes say what a thing is, not where it was first used:** `.data-table`, `.text-input`,
  `.primary-cell`, `.amount-cell`, `.money`. A feature's own styles sit beside it (`YearReview.css`).

## Where things are

| Path | What it does |
| --- | --- |
| `src/lib/parser.ts` | Reads statement text: BMO, other banks, and cards with a saved layout (card profile) |
| `src/lib/categorize.ts` | Picks a category: saved merchant rules first, then keywords |
| `src/lib/fixedExpenses.ts` | Fixed expenses and income, including past amounts and what each cost in a month |
| `src/lib/merchantNames.ts` | Short store names from raw statement lines ("COSTCO WHOLESALE #1234" → "Costco") |
| `src/lib/statementPeriod.ts` | Billing periods, including ones that cross New Year |
| `src/lib/batchWrites.ts` | Firestore writes in batches of 500 (Firestore's limit) |
| `functions/src/payroll.ts` | Paycheques from paystubs: CPP, CPP2, EI, Ontario and federal tax, pay dates. Shared with the app |
| `src/lib/paystub.ts` | Turns what Claude read off a paystub into amounts, and checks they add up |
| `functions/src/categories.ts` | Categories offered to Claude; a test keeps it in step with `src/types/index.ts` |
