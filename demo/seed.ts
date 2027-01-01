/**
 * Demo mode only: a made-up household with two cards and two years of statements up to today, so the
 * screens can be looked at without signing in to real data. It uses every feature: its own categories,
 * notes and tags, money paid back, refunds, card payments and cashback, bills that changed, ended or are
 * still to start, income history, purchase alerts and a closed year.
 *
 * Every month is drawn from its own seed, so a month keeps its numbers as time goes on; only new months
 * are added.
 */
import { Timestamp } from './fakeFirestore';
import { contributions, incomeTax, payDatesInYear, payrollYear, type IncomeChange, type Paystub } from '../functions/src/payroll';

const H = 'households/demo';
const ALEX = 'Alex Morgan';
const SAM = 'Sam Lee';
const PEOPLE = [ALEX, SAM];
/** Whose BMO card an alert's last four digits are */
const ENDINGS: Record<string, string> = { '4417': ALEX, '2286': SAM };
const endingOf = (who: string) => (who === ALEX ? '4417' : '2286');

/** Random numbers from a name, the same every time for the same name */
function rng(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const cents = (n: number) => Math.round(n * 100) / 100;
const monthKey = (d: Date) => iso(d).slice(0, 7);
const lastDayOf = (key: string) => `${key}-${new Date(+key.slice(0, 4), +key.slice(5, 7), 0).getDate()}`;

/* ── Where the money goes ── */

interface Shop {
  /** As the statement prints it */
  d: string;
  cat: string;
  lo: number;
  hi: number;
  /** Visits a month, both cards together */
  perMonth: number;
  /** The share put on the Amex (Alex's); the rest goes on the BMO */
  amex?: number;
  /** Only this person shops here */
  who?: string;
  /** What the household's category rule matches, when it isn't the first word or two */
  pattern?: string;
}

// Everyday places, paid in person
const EVERYDAY: Shop[] = [
  { d: 'LOBLAWS #1042 TORONTO ON', cat: 'Groceries', lo: 48, hi: 210, perMonth: 3.2, amex: 0.5, pattern: 'LOBLAWS' },
  { d: "NOFRILLS DAVE'S #3511", cat: 'Groceries', lo: 32, hi: 125, perMonth: 2.4, pattern: 'NOFRILLS' },
  { d: 'FARM BOY #27 TORONTO', cat: 'Groceries', lo: 22, hi: 85, perMonth: 1.5, amex: 0.5, pattern: 'FARM BOY' },
  { d: 'LCBO/RAO #0217', cat: 'Alcohol & Liquor', lo: 18, hi: 72, perMonth: 1.3, pattern: 'LCBO' },
  { d: 'SHELL C02154', cat: 'Gas & Fuel', lo: 48, hi: 88, perMonth: 2.2, pattern: 'SHELL' },
  { d: 'PETRO-CANADA 74412', cat: 'Gas & Fuel', lo: 45, hi: 82, perMonth: 0.7, pattern: 'PETRO-CANADA' },
  { d: 'PRESTO AUTOLOAD', cat: 'Rides & Transit', lo: 40, hi: 40, perMonth: 1, who: SAM, pattern: 'PRESTO' },
  { d: 'UBER *TRIP', cat: 'Rides & Transit', lo: 11, hi: 38, perMonth: 1.2, amex: 0.5, pattern: 'UBER *TRIP' },
  { d: 'GREEN P PARKING 203', cat: 'Rides & Transit', lo: 4, hi: 16, perMonth: 0.8, pattern: 'GREEN P' },
  { d: 'UBER *EATS', cat: 'Restaurants & Dining', lo: 26, hi: 68, perMonth: 1.6, amex: 0.6, pattern: 'UBER *EATS' },
  { d: 'PIZZERIA LIBRETTO', cat: 'Restaurants & Dining', lo: 42, hi: 118, perMonth: 0.7, amex: 0.7 },
  { d: 'PAI NORTHERN THAI', cat: 'Restaurants & Dining', lo: 38, hi: 96, perMonth: 0.5, amex: 0.7 },
  { d: 'FRESHII #112', cat: 'Restaurants & Dining', lo: 13, hi: 19, perMonth: 1.4, who: SAM },
  { d: 'TIM HORTONS #2231', cat: 'Coffee shops', lo: 2.5, hi: 14, perMonth: 4.5, pattern: 'TIM HORTONS' },
  { d: 'BALZACS COFFEE', cat: 'Coffee shops', lo: 4.5, hi: 16, perMonth: 2, amex: 0.5 },
  { d: '7-ELEVEN #33217', cat: 'Convenience Store', lo: 3, hi: 18, perMonth: 0.7, pattern: '7-ELEVEN' },
  { d: 'SHOPPERS DRUG MART #0812', cat: 'Health', lo: 9, hi: 68, perMonth: 1.5, pattern: 'SHOPPERS DRUG MART' },
  { d: 'REXALL #7314', cat: 'Health', lo: 8, hi: 40, perMonth: 0.4, pattern: 'REXALL' },
  { d: 'CINEPLEX #9112', cat: 'Entertainment', lo: 24, hi: 58, perMonth: 0.4, amex: 0.5, pattern: 'CINEPLEX' },
  { d: 'CANADIAN TIRE #0345', cat: 'Shopping - General', lo: 18, hi: 140, perMonth: 0.6, pattern: 'CANADIAN TIRE' },
  { d: 'PET VALU #318', cat: 'Pets', lo: 32, hi: 96, perMonth: 1, pattern: 'PET VALU' },
  { d: 'INDIGO #921', cat: 'Kids & Childcare', lo: 14, hi: 60, perMonth: 0.5, pattern: 'INDIGO' },
];

// Online shops, as a card statement shows them ("SP * <store>")
const ONLINE: Shop[] = [
  { d: 'SP * DEATH WISH COFFEE', cat: 'Groceries', lo: 22, hi: 60, perMonth: 0.9 },
  { d: 'SP * GRAZA', cat: 'Groceries', lo: 18, hi: 45, perMonth: 0.4 },
  { d: 'SP * OLIPOP', cat: 'Groceries', lo: 30, hi: 48, perMonth: 0.5 },
  { d: 'SP * FISHWIFE', cat: 'Groceries', lo: 24, hi: 70, perMonth: 0.3 },
  { d: 'SP * OMSOM', cat: 'Groceries', lo: 20, hi: 55, perMonth: 0.3 },
  { d: 'SP * BRIGHTLAND', cat: 'Groceries', lo: 38, hi: 95, perMonth: 0.2 },
  { d: 'SP * GYMSHARK', cat: 'Shopping - Clothing', lo: 40, hi: 140, perMonth: 0.5 },
  { d: 'SP * ALLBIRDS', cat: 'Shopping - Clothing', lo: 110, hi: 180, perMonth: 0.2 },
  { d: 'SP * KOTN', cat: 'Shopping - Clothing', lo: 45, hi: 160, perMonth: 0.35 },
  { d: 'SP * FRANK AND OAK', cat: 'Shopping - Clothing', lo: 60, hi: 220, perMonth: 0.3 },
  { d: 'SP * SKIMS', cat: 'Shopping - Clothing', lo: 38, hi: 120, perMonth: 0.35, who: SAM },
  { d: 'SP * BOMBAS', cat: 'Shopping - Clothing', lo: 18, hi: 60, perMonth: 0.35 },
  { d: 'SP * PEACE COLLECTIVE', cat: 'Shopping - Clothing', lo: 40, hi: 90, perMonth: 0.3 },
  { d: 'SP * BROOKLINEN', cat: 'Shopping - Home', lo: 90, hi: 320, perMonth: 0.15 },
  { d: 'SP * RUGGABLE', cat: 'Shopping - Home', lo: 150, hi: 450, perMonth: 0.06 },
  { d: 'SP * RIDGE WALLET', cat: 'Shopping - General', lo: 95, hi: 160, perMonth: 0.05 },
  { d: 'SP * KYLIE COSMETICS', cat: 'Health', lo: 25, hi: 80, perMonth: 0.45, who: SAM },
  { d: 'SP * WILD ONE', cat: 'Pets', lo: 25, hi: 90, perMonth: 0.3 },
  { d: 'SP * MINI MIOCHE', cat: 'Kids & Childcare', lo: 28, hi: 96, perMonth: 0.45 },
];
const SHOPS = [...EVERYDAY, ...ONLINE];

/** More shopping before Christmas, less after; more dining and drinks over the holidays and in summer */
function season(cat: string, month: number): number {
  if (cat.startsWith('Shopping')) return [0.7, 0.8, 1, 1, 1, 1, 1, 1, 1.1, 1, 1.5, 1.7][month];
  if (cat === 'Restaurants & Dining' || cat === 'Alcohol & Liquor') return [0.8, 0.9, 1, 1, 1.1, 1.2, 1.3, 1.2, 1, 1, 1, 1.4][month];
  if (cat === 'Gas & Fuel') return [0.9, 0.9, 1, 1, 1.1, 1.2, 1.3, 1.3, 1, 1, 0.9, 1][month];
  return 1;
}

/** The same charge every month on a set day: subscriptions, the phone, the gym, the card's fee */
interface Monthly {
  d: string; cat: string; card: 'bmo' | 'amex'; who: string; day: number; amount: number;
  /** First and last month charged, months from now (0 = this month) */
  from?: number; until?: number;
  /** A price change: the new amount from that many months from now */
  change?: [number, number];
}
const MONTHLY: Monthly[] = [
  { d: 'NETFLIX.COM', cat: 'Subscriptions', card: 'bmo', who: SAM, day: 12, amount: 18.99, change: [-5, 20.99] },
  { d: 'SPOTIFY P3C2A1', cat: 'Subscriptions', card: 'amex', who: ALEX, day: 3, amount: 16.99 },
  { d: 'DISNEYPLUS', cat: 'Subscriptions', card: 'bmo', who: ALEX, day: 22, amount: 14.99, until: -4 },
  { d: 'APPLE.COM/BILL', cat: 'Subscriptions', card: 'amex', who: ALEX, day: 17, amount: 3.99 },
  { d: 'CRAVE*BELL MEDIA', cat: 'Subscriptions', card: 'bmo', who: SAM, day: 26, amount: 22.59, from: -3 },
  { d: 'ROGERS WIRELESS', cat: 'Utilities', card: 'bmo', who: ALEX, day: 8, amount: 96.05, change: [-9, 101.7] },
  { d: 'GOODLIFE CLUBS', cat: 'Health', card: 'bmo', who: SAM, day: 1, amount: 64.99 },
  { d: 'MONTHLY CARD FEE', cat: 'Fees & Charges', card: 'amex', who: ALEX, day: 5, amount: 12.99 },
];

/** Bigger days, each year: tagged, some with notes, some paid back */
interface OneOff { md: string; d: string; cat: string; amount: number; card: 'bmo' | 'amex'; who: string; tags?: string[]; note?: string; reimbursed?: boolean; lastYearOnly?: boolean; firstYearOnly?: boolean }
const ONE_OFFS: OneOff[] = [
  { md: '03-10', d: 'PORTER AIRLINES', cat: 'Travel', amount: 348.6, card: 'amex', who: ALEX, tags: ['Work travel'], note: 'Ottawa conference. Expensed.', reimbursed: true },
  { md: '03-11', d: 'MARRIOTT OTTAWA', cat: 'Travel', amount: 412.88, card: 'amex', who: ALEX, tags: ['Work travel'], note: 'Two nights. Expensed.', reimbursed: true },
  { md: '04-12', d: 'SP * MINI MIOCHE', cat: 'Kids & Childcare', amount: 84, card: 'bmo', who: SAM, tags: ["Stevie's birthday"] },
  { md: '04-12', d: 'PARTY CITY #112', cat: 'Kids & Childcare', amount: 46.3, card: 'bmo', who: SAM, tags: ["Stevie's birthday"] },
  { md: '04-13', d: 'BONJOUR BREAD BAKERY', cat: 'Kids & Childcare', amount: 58, card: 'bmo', who: ALEX, tags: ["Stevie's birthday"], note: 'The cake' },
  { md: '07-17', d: 'AIRBNB * HMQ4K2XZ', cat: 'Travel', amount: 1184.4, card: 'amex', who: ALEX, tags: ['Cottage trip'], note: 'Three nights near Huntsville' },
  { md: '07-17', d: 'FOODLAND HUNTSVILLE', cat: 'Groceries', amount: 142.67, card: 'bmo', who: SAM, tags: ['Cottage trip'] },
  { md: '07-17', d: 'LCBO/RAO #0431 HUNTSVILLE', cat: 'Alcohol & Liquor', amount: 86.15, card: 'bmo', who: ALEX, tags: ['Cottage trip'] },
  { md: '07-20', d: 'PETRO-CANADA 80271', cat: 'Gas & Fuel', amount: 71.2, card: 'bmo', who: ALEX, tags: ['Cottage trip'] },
  { md: '10-15', d: 'MIDAS #1133', cat: 'Auto & Maintenance', amount: 389.4, card: 'bmo', who: ALEX, note: 'Winter tires on' },
  { md: '11-28', d: 'BEST BUY #961', cat: 'Shopping - General', amount: 649.99, card: 'amex', who: ALEX, note: 'New TV, Black Friday', lastYearOnly: true },
  { md: '08-23', d: 'IKEA NORTH YORK', cat: 'Shopping - Home', amount: 412.35, card: 'bmo', who: SAM, note: 'Bunk bed and shelves', firstYearOnly: true },
];

/** Days of the week people go out (Friday, Saturday) or shop for groceries (Saturday, Sunday) */
function nudge(cat: string, d: Date, r: () => number): Date {
  const to = (days: number[]) => {
    const k = days[Math.floor(r() * days.length)];
    return addDays(d, (k - d.getDay() + 7) % 7);
  };
  if ((cat === 'Restaurants & Dining' || cat === 'Alcohol & Liquor') && r() < 0.55) return to([5, 6]);
  if (cat === 'Groceries' && r() < 0.35) return to([6, 0]);
  return d;
}

export function seed(): [string, Record<string, unknown>][] {
  const out: [string, Record<string, unknown>][] = [];
  const put = (path: string, data: Record<string, unknown>) => out.push([path, data]);

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const Y = today.getFullYear();
  /** 'YYYY-MM', months from now */
  const mk = (months: number) => monthKey(new Date(Y, today.getMonth() + months, 1));

  put('users/demo-user', { householdId: 'demo' });
  put(H, {
    name: 'Demo Household', createdBy: 'demo-user', onboardingComplete: true,
    monthBasis: 'spent', closedYears: [String(Y - 2)], largePurchaseAmount: 300,
    customCategories: [
      { name: 'Housing', parent: null },
      { name: 'Kids & Childcare', parent: null },
      { name: 'Coffee shops', parent: 'Food & Dining' },
      { name: 'Gifts', parent: 'Shopping' },
    ],
    alerts: {
      connectedAt: Timestamp.fromDate(new Date(Y - 1, 8, 14)),
      lastReceivedAt: Timestamp.fromDate(new Date(Math.max(today.getTime(), now.getTime() - 2 * 3600_000))),
      endingsSeen: Object.keys(ENDINGS),
    },
  });
  put(`${H}/members/demo-user`, { name: ALEX, email: 'alex@example.com', joinedAt: Timestamp.fromDate(new Date(Y - 2, 0, 4)) });
  put(`${H}/members/demo-user-2`, { name: SAM, email: 'sam@example.com', role: 'admin', joinedAt: Timestamp.fromDate(new Date(Y - 2, 0, 6)) });
  put(`${H}/members/demo-user-3`, { name: 'Jordan Lee', email: 'jordan@example.com', role: 'user', joinedAt: Timestamp.fromDate(new Date(Y - 1, 5, 2)) });
  put('householdInvites/demo-invite', {
    householdId: 'demo', householdName: 'Demo Household', email: 'riley@example.com', role: 'member',
    invitedBy: 'demo-user', invitedByName: ALEX, createdAt: Timestamp.fromDate(addDays(today, -2)), expiresAt: Timestamp.fromDate(addDays(today, 5)),
  });
  put(`${H}/cardProfiles/bmo`, {
    cardLabel: 'BMO Mastercard', bankName: 'BMO', cardholders: PEOPLE, cardholderPatterns: ['MR ALEX MORGAN', 'MS SAM LEE'],
    hasSections: true, useTwoDateFormat: true, creditIndicator: 'CR', alertEndings: ENDINGS,
  });
  put(`${H}/cardProfiles/amex`, {
    cardLabel: 'Amex Cobalt', bankName: 'American Express', cardholders: [ALEX], cardholderPatterns: ['ALEX MORGAN'],
    hasSections: false, useTwoDateFormat: false, creditIndicator: '-',
  });

  // Bills not on a card. Rent goes up each September; the car is paid off; daycare ends when school starts
  put(`${H}/fixedExpenses/rent`, {
    label: 'Rent', amount: 2350, category: 'Housing', frequency: 'monthly', startDate: `${Y - 4}-09-01`,
    earlier: [{ until: `${Y - 2}-08`, amount: 2180 }, { until: `${Y - 1}-08`, amount: 2250 }],
  });
  put(`${H}/fixedExpenses/tenant`, { label: 'Tenant insurance', amount: 28, category: 'Housing', frequency: 'monthly', startDate: `${Y - 4}-09-01` });
  put(`${H}/fixedExpenses/hydro`, { label: 'Toronto Hydro', amount: 110, category: 'Utilities', frequency: 'monthly', startDate: `${Y - 4}-09-01`, earlier: [{ until: `${Y - 1}-04`, amount: 96 }] });
  put(`${H}/fixedExpenses/enbridge`, { label: 'Enbridge Gas', amount: 85, category: 'Utilities', frequency: 'monthly', startDate: `${Y - 4}-09-01` });
  put(`${H}/fixedExpenses/internet`, { label: 'Internet', amount: 75, category: 'Utilities', frequency: 'monthly', startDate: `${Y - 4}-09-01` });
  put(`${H}/fixedExpenses/insurance`, { label: 'Car insurance', amount: 185, category: 'Auto & Maintenance', frequency: 'monthly', startDate: `${Y - 5}-05-01`, earlier: [{ until: mk(-1), amount: 172 }] });
  put(`${H}/fixedExpenses/carloan`, { label: 'Car loan', amount: 415, category: 'Auto & Maintenance', frequency: 'monthly', startDate: `${Y - 5}-05-01`, endDate: lastDayOf(mk(-3)) });
  put(`${H}/fixedExpenses/daycare`, { label: 'Daycare', amount: 460, category: 'Kids & Childcare', frequency: 'monthly', startDate: `${Y - 2}-09-01`, endDate: lastDayOf(mk(8)) });
  put(`${H}/fixedExpenses/swim`, { label: 'Swim lessons', amount: 96, category: 'Kids & Childcare', frequency: 'monthly', startDate: `${mk(1)}-01` });

  // Alex: paystubs, with a raise coming. Sam: typed amounts, with an earlier one before a raise.
  const stub = demoPaystub(today, 85_000);
  const raise: IncomeChange = { id: 'demo-raise', kind: 'raise', date: iso(addDays(new Date(`${stub.payDate}T00:00`), 14 * 5)), salary: 91_000, role: 'Operations manager', createdBy: 'demo-user' };
  put(`${H}/incomeSources/alex`, {
    person: ALEX, amount: 4800, job: { employer: 'Northwind Logistics', role: 'Operations lead', frequency: 'biweekly', salary: 85_000 },
    since: `${Y - 2}-01-01`, paystubs: [stub], changes: [raise],
  });
  put(`${H}/incomeSources/sam`, {
    person: SAM, amount: 3900, since: `${Y - 2}-01-01`, job: { employer: 'Harbourfront Dental', role: 'Dental hygienist' },
    earlier: [{ until: `${Y - 1}-05`, amount: 3650, job: { employer: 'Harbourfront Dental', role: 'Dental hygienist' } }],
  });

  for (const [cat, amt] of [['Groceries', 900], ['Food & Dining', 300], ['Shopping', 450], ['Pets', 100], ['Kids & Childcare', 120], ['Subscriptions', 75]] as const) {
    put(`${H}/budgetGoals/${cat.replace(/\W/g, '')}`, { category: cat, monthlyAmount: amt });
  }
  // One rule per place, as the household's first statement made them
  const rules = new Map<string, string>();
  for (const s of SHOPS) rules.set(s.pattern ?? s.d.replace(/^SP \* /, '').split(/[#*0-9]/)[0].trim(), s.cat);
  for (const m of MONTHLY) rules.set(m.d.split(/[*0-9]/)[0].replace(/\.COM.*$/, '').trim(), m.cat);
  for (const [pattern, category] of rules) put(`${H}/categoryMappings/${pattern.replace(/\W/g, '').slice(0, 24)}`, { merchantPattern: pattern, category });

  /* ── Statements: BMO closes on the 20th, the Amex on the 5th, from January two years ago to today ── */
  let n = 0;
  const bmoSpentByYear = new Map<number, number>();
  // The latest BMO statement that has arrived: a few purchases on it are left to review, one is waiting to be paid back
  const latestBmoEnd = (() => {
    const e = new Date(Y, today.getMonth(), 20);
    return e >= today ? new Date(Y, today.getMonth() - 1, 20) : e;
  })();

  const cycle = (card: 'bmo' | 'amex', start: Date, end: Date, prevTotal: number | null): number => {
    const open = end >= today;
    const id = open ? `live_${card}_${iso(start)}` : `${card}-${iso(end)}`; // open ones named like alerts name them
    const r = rng(`${card}|${iso(start)}`);
    // Amex purchases so far come from a screenshot taken two days ago; BMO ones come in as alerts
    const lastDay = open ? (card === 'amex' ? addDays(today, -2) : today) : end;
    if (lastDay < start) return 0;
    const days = Math.round((lastDay.getTime() - start.getTime()) / 86400000) + 1;
    const month = (start.getDate() > 15 ? end : start).getMonth();
    const latest = card === 'bmo' && iso(end) === iso(latestBmoEnd);
    let purchases = 0;
    let credits = 0;
    const txn = (data: Record<string, unknown> & { transDate: string; amount: number; isCredit: boolean; cardholder: string }) => {
      if (data.transDate > iso(lastDay) || data.transDate < iso(start)) return;
      const isPurchase = !data.isCredit;
      if (isPurchase) purchases += data.amount; else if (data.category !== 'Payment') credits += data.amount;
      if (isPurchase && card === 'bmo') bmoSpentByYear.set(+data.transDate.slice(0, 4), (bmoSpentByYear.get(+data.transDate.slice(0, 4)) ?? 0) + data.amount);
      put(`${H}/transactions/t${++n}`, {
        statementId: id, postingDate: data.transDate, cardProfileId: card,
        source: open ? (card === 'bmo' ? 'alert' : 'screenshot') : 'pdf',
        ...(open && card === 'bmo' ? { cardEnding: endingOf(data.cardholder) } : {}),
        ...data,
        confirmed: data.confirmed ?? (open ? r() > 0.3 : !(latest && r() < 0.12)),
      });
    };

    for (const s of SHOPS) {
      const share = card === 'amex' ? (s.who && s.who !== ALEX ? 0 : s.amex ?? 0) : 1 - (s.who === ALEX ? 0 : s.amex ?? 0);
      const lambda = s.perMonth * share * season(s.cat, month) * (days / 30.4) * (0.75 + r() * 0.5);
      const visits = Math.floor(lambda + r());
      for (let v = 0; v < visits; v++) {
        const d = nudge(s.cat, addDays(start, Math.floor(r() * days)), r);
        const amount = cents(s.lo + (s.hi - s.lo) * r() ** 1.4);
        const who = card === 'amex' ? ALEX : s.who ?? (r() < 0.55 ? ALEX : SAM);
        let category = s.cat;
        const extra: Record<string, unknown> = {};
        // Christmas shopping: some of it is gifts, tagged with the year
        if (s.cat.startsWith('Shopping') && (d.getMonth() === 10 && d.getDate() >= 15 || d.getMonth() === 11 && d.getDate() <= 20) && r() < 0.5) {
          category = 'Gifts';
          extra.tags = [`Christmas ${d.getFullYear()}`];
        }
        // A dinner out with friends, split: the household paid its half
        if (s.cat === 'Restaurants & Dining' && amount >= 75 && r() < 0.4) {
          extra.partialPayAmount = cents(amount / 2);
          extra.note = 'Split with friends';
        }
        txn({ transDate: iso(d), description: s.d, amount, isCredit: false, cardholder: who, category, ...extra });
        // Some clothes go back: the same line, as a credit, a week or two later
        if (s.cat === 'Shopping - Clothing' && r() < 0.12) {
          const back = addDays(d, 6 + Math.floor(r() * 9));
          txn({ transDate: iso(back > lastDay ? lastDay : back), description: s.d, amount, isCredit: true, cardholder: who, category, confirmed: true });
        }
      }
    }

    for (const m of MONTHLY) {
      if (m.card !== card) continue;
      for (let d = new Date(start.getFullYear(), start.getMonth(), m.day); d <= lastDay; d = new Date(d.getFullYear(), d.getMonth() + 1, m.day)) {
        if (d < start) continue;
        const key = monthKey(d);
        if ((m.from !== undefined && key < mk(m.from)) || (m.until !== undefined && key > mk(m.until))) continue;
        const amount = m.change && key >= mk(m.change[0]) ? m.change[1] : m.amount;
        txn({ transDate: iso(d), description: m.d, amount, isCredit: false, cardholder: m.who, category: m.cat, confirmed: true });
      }
    }

    for (const o of ONE_OFFS) {
      if (o.card !== card) continue;
      for (const y of [Y - 2, Y - 1, Y]) {
        if ((o.lastYearOnly && y !== Y - 1) || (o.firstYearOnly && y !== Y - 2)) continue;
        txn({
          transDate: `${y}-${o.md}`, description: o.d, amount: o.amount, isCredit: false, cardholder: o.who, category: o.cat, confirmed: true,
          ...(o.tags ? { tags: o.tags } : {}), ...(o.note ? { note: o.note } : {}), ...(o.reimbursed ? { reimbursed: true } : {}),
        });
      }
    }

    // A rug bought for family, waiting to be paid back
    if (latest) {
      const d = addDays(end, -6);
      txn({
        transDate: iso(d), description: 'SP * RUGGABLE', amount: 389, isCredit: false, cardholder: SAM, category: 'Shopping - Home',
        reimbursePending: true, pendingSince: iso(addDays(d, 2)), note: 'For Mom. She’s paying us back.', confirmed: true,
      });
    }
    // Last statement paid in full on its due date
    if (prevTotal !== null && prevTotal > 0) {
      txn({ transDate: iso(addDays(start, 20)), description: 'PAYMENT RECEIVED - THANK YOU', amount: cents(prevTotal), isCredit: true, cardholder: ALEX, category: 'Payment', confirmed: true });
    }
    // BMO pays cashback once a year, on the January statement: 1% of last year's purchases
    if (card === 'bmo' && end.getMonth() === 0 && end.getFullYear() > Y - 2) {
      const earned = bmoSpentByYear.get(end.getFullYear() - 1) ?? 0;
      if (earned > 0) txn({ transDate: iso(addDays(end, -3)), description: 'CASHBACK REDEMPTION', amount: cents(earned * 0.01), isCredit: true, cardholder: ALEX, category: 'Cashback', confirmed: true });
    }

    const total = cents(purchases - credits);
    put(`${H}/statements/${id}`, {
      filename: open ? (card === 'bmo' ? 'BMO purchase alerts' : 'Added by hand') : `${card}-${iso(end)}.pdf`,
      statementDate: iso(end), periodStart: iso(start), periodEnd: iso(end),
      totalBalance: open ? 0 : total, uploadedAt: Timestamp.fromDate(open ? today : addDays(end, 2)), cardProfileId: card,
      status: open ? 'in-progress' : 'finalized', ...(open ? { source: card === 'bmo' ? 'alerts' : 'screenshot' } : {}),
    });
    return total;
  };

  for (const [card, closeDay] of [['bmo', 20], ['amex', 5]] as const) {
    let prev: number | null = null;
    for (let m = 0; ; m++) {
      const start = addDays(new Date(Y - 2, m - 1, closeDay), 1);
      const end = new Date(Y - 2, m, closeDay);
      // Start with the first statement that counts as January two years ago
      if (monthKey(start.getDate() > 15 ? end : start) < `${Y - 2}-01`) continue;
      prev = cycle(card, start, end, prev);
      if (end >= today) break;
    }
  }
  return out;
}

/** Alex's latest paystub: every two weeks from the first Friday in January, worked out from January so the year-to-date totals add up */
function demoPaystub(today: Date, salary: number): Paystub {
  const todayIso = iso(today);
  // Early in January there may be no cheque yet this year: then the last one is December's
  let year = today.getFullYear();
  let dates = payDatesInYear('biweekly', `${year}-01-09`, year).filter((d) => d <= todayIso);
  if (!dates.length) {
    year -= 1;
    dates = payDatesInYear('biweekly', `${year}-01-09`, year);
  }
  const y = payrollYear(year);
  const gross = Math.round((salary / 26) * 100) / 100;
  const preTax = Math.round(gross * 0.05 * 100) / 100; // 5% pension
  const afterTax = 32.5; // health and dental
  let ytd = { pensionable: 0, cpp: 0, cpp2: 0, ei: 0 };
  let last = { cpp: 0, cpp2: 0, ei: 0, tax: 0 };
  for (let i = 0; i < dates.length; i++) {
    const c = contributions(y, 26, gross, 0, ytd);
    last = { ...c, tax: incomeTax(y, 26, { gross, taxableBenefits: 0, preTax, ...c }) };
    ytd = { pensionable: ytd.pensionable + gross, cpp: ytd.cpp + c.cpp, cpp2: ytd.cpp2 + c.cpp2, ei: ytd.ei + c.ei };
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    id: 'demo-stub', frequency: 'biweekly', payDate: dates[dates.length - 1], employer: 'Northwind Logistics', role: 'Operations lead',
    jobStart: `${today.getFullYear() - 4}-03-04`,
    gross, regularGross: gross, taxableBenefits: 0, preTax, afterTax, ...last,
    net: r(gross - last.tax - last.cpp - last.cpp2 - last.ei - preTax - afterTax),
    ytd: { gross: r(ytd.pensionable), taxableBenefits: 0, cpp: r(ytd.cpp), cpp2: r(ytd.cpp2), ei: r(ytd.ei) },
    uploadedBy: 'demo-user', uploadedAt: new Date(`${dates[dates.length - 1]}T12:00`).toISOString(),
  };
}
