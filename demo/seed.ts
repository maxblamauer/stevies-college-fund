/**
 * Demo mode only: a made-up household with two cards and a year of statements, so the screens can be
 * looked at without signing in to real data. Same numbers every time (seeded random).
 */
import { Timestamp } from './fakeFirestore';
import { contributions, incomeTax, payDatesInYear, payrollYear, type Paystub } from '../functions/src/payroll';

const H = 'households/demo';
let s = 42;
const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// [description, category, low, high, visits per month]. Online shops, as a card statement shows them ("SP * <store>")
const MERCHANTS: [string, string, number, number, number][] = [
  ['SP * DEATH WISH COFFEE', 'Groceries', 22, 60, 2],
  ['SP * GRAZA', 'Groceries', 18, 45, 1.5],
  ['SP * OLIPOP', 'Groceries', 30, 48, 1.5],
  ['SP * FISHWIFE', 'Groceries', 24, 70, 1],
  ['SP * OMSOM', 'Groceries', 20, 55, 1],
  ['SP * BRIGHTLAND', 'Groceries', 38, 95, 0.6],
  ['SP * GYMSHARK', 'Shopping - Clothing', 40, 140, 0.8],
  ['SP * ALLBIRDS', 'Shopping - Clothing', 110, 180, 0.5],
  ['SP * KOTN', 'Shopping - Clothing', 45, 160, 0.6],
  ['SP * FRANK AND OAK', 'Shopping - Clothing', 60, 220, 0.5],
  ['SP * SKIMS', 'Shopping - Clothing', 38, 120, 0.6],
  ['SP * BOMBAS', 'Shopping - Clothing', 18, 60, 0.7],
  ['SP * PEACE COLLECTIVE', 'Shopping - Clothing', 40, 90, 0.4],
  ['SP * BROOKLINEN', 'Shopping - Home', 90, 320, 0.3],
  ['SP * RUGGABLE', 'Shopping - Home', 150, 450, 0.15],
  ['SP * RIDGE WALLET', 'Shopping - General', 95, 160, 0.15],
  ['SP * KYLIE COSMETICS', 'Health', 25, 80, 1],
  ['SP * WILD ONE', 'Pets', 25, 90, 0.8],
];
const PEOPLE = ['Alex Morgan', 'Sam Lee'];

export function seed(): [string, Record<string, unknown>][] {
  const out: [string, Record<string, unknown>][] = [];
  const put = (path: string, data: Record<string, unknown>) => out.push([path, data]);

  put('users/demo-user', { householdId: 'demo' });
  put(H, {
    name: 'Demo Household', createdBy: 'demo-user', onboardingComplete: true,
    monthBasis: 'spent', closedYears: [], customCategories: [],
  });
  put(`${H}/members/demo-user`, { name: 'Alex Morgan', email: 'alex@example.com', joinedAt: Timestamp.now() });
  put(`${H}/members/demo-user-2`, { name: 'Sam Lee', email: 'sam@example.com', joinedAt: Timestamp.now() });
  put(`${H}/cardProfiles/bmo`, {
    cardLabel: 'BMO Mastercard', bankName: 'BMO', cardholders: PEOPLE, cardholderPatterns: ['MR ALEX MORGAN', 'MS SAM LEE'],
    hasSections: true, useTwoDateFormat: true, creditIndicator: 'CR',
  });
  put(`${H}/cardProfiles/amex`, {
    cardLabel: 'Amex Cobalt', bankName: 'American Express', cardholders: ['Alex Morgan'], cardholderPatterns: ['ALEX MORGAN'],
    hasSections: false, useTwoDateFormat: false, creditIndicator: '-',
  });
  put(`${H}/fixedExpenses/rent`, { label: 'Rent', amount: 2350, category: 'Utilities', frequency: 'monthly', startDate: '2025-01-01' });
  put(`${H}/fixedExpenses/hydro`, { label: 'Toronto Hydro', amount: 110, category: 'Utilities', frequency: 'monthly', startDate: '2025-01-01' });
  put(`${H}/fixedExpenses/insurance`, { label: 'Car insurance', amount: 185, category: 'Auto & Maintenance', frequency: 'monthly', startDate: '2025-01-01' });
  put(`${H}/incomeSources/alex`, { person: 'Alex Morgan', amount: 4800, paystubs: [demoPaystub(iso(new Date()), 85_000)] });
  put(`${H}/incomeSources/sam`, { person: 'Sam Lee', amount: 3900 });
  for (const [cat, amt] of [['Groceries', 350], ['Shopping', 600], ['Health', 60], ['Pets', 60]] as const) {
    put(`${H}/budgetGoals/${cat.replace(/\W/g, '')}`, { category: cat, monthlyAmount: amt });
  }
  for (const [d, cat] of MERCHANTS.map((m) => [m[0], m[1]])) {
    put(`${H}/categoryMappings/${d.replace(/\W/g, '').slice(0, 20)}`, { merchantPattern: d.replace(/^SP \* /, '').split(/[#*0-9]/)[0].trim(), category: cat });
  }

  // BMO: statements close on the 20th; Amex on the 5th. Jan 2026 to now, then one open cycle each.
  const today = new Date(2026, 11, 29);
  let n = 0;
  const cycle = (card: 'bmo' | 'amex', start: Date, end: Date, open: boolean) => {
    const id = open ? `live_${card}_${iso(start)}` : `${card}-${iso(end)}`; // open ones named like alerts name them
    const scale = card === 'bmo' ? 1 : 0.35;
    let total = 0;
    const lastDay = open ? today : end;
    const days = Math.round((lastDay.getTime() - start.getTime()) / 86400000) + 1;
    for (const [desc, cat, lo, hi, perMonth] of MERCHANTS) {
      const visits = Math.round(perMonth * scale * (days / 30) * (0.6 + rand() * 0.8));
      for (let v = 0; v < visits; v++) {
        const day = new Date(start.getTime() + Math.floor(rand() * days) * 86400000);
        const amount = Math.round((lo + rand() * (hi - lo)) * 100) / 100;
        total += amount;
        const holder = card === 'amex' ? 'Alex Morgan' : pick(PEOPLE);
        // Alerts name the card by its last four: each BMO cardholder has their own card
        const cardEnding = card === 'amex' ? '1005' : holder === PEOPLE[0] ? '4417' : '2286';
        put(`${H}/transactions/t${++n}`, {
          statementId: id, transDate: iso(day), postingDate: iso(day), description: desc, amount, isCredit: false,
          cardholder: holder, category: cat, cardProfileId: card,
          confirmed: open ? rand() > 0.4 : true, source: open ? 'alert' : 'pdf',
          ...(open ? { cardEnding } : {}),
        });
      }
    }
    if (!open && rand() > 0.7) {
      put(`${H}/transactions/t${++n}`, {
        statementId: id, transDate: iso(end), postingDate: iso(end), description: 'SP * ALLBIRDS REFUND', amount: 142.5, isCredit: true,
        cardholder: PEOPLE[0], category: 'Shopping - Clothing', cardProfileId: card, confirmed: true, source: 'pdf',
      });
    }
    put(`${H}/statements/${id}`, {
      filename: `${card}-${iso(end)}.pdf`, statementDate: iso(end), periodStart: iso(start), periodEnd: iso(end),
      totalBalance: Math.round(total * 100) / 100, uploadedAt: Timestamp.fromDate(end), cardProfileId: card,
      status: open ? 'in-progress' : 'finalized',
    });
  };
  for (const [card, closeDay] of [['bmo', 20], ['amex', 5]] as const) {
    for (let m = 0; ; m++) {
      const start = new Date(2025, 11 + m, closeDay + 1);
      const end = new Date(2026, m, closeDay);
      const open = end >= today;
      cycle(card, start, end, open);
      if (open) break;
    }
  }
  return out;
}

/** Alex's latest paystub: $85,000 a year every two weeks, worked out from January so the year-to-date totals add up */
function demoPaystub(today: string, salary: number): Paystub {
  const year = +today.slice(0, 4);
  const y = payrollYear(year);
  const dates = payDatesInYear('biweekly', `${year}-01-09`, year).filter((d) => d <= today);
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
    id: 'demo-stub', frequency: 'biweekly', payDate: dates.at(-1) ?? `${year}-01-09`, employer: 'Northwind Logistics',
    gross, regularGross: gross, taxableBenefits: 0, preTax, afterTax, ...last,
    net: r(gross - last.tax - last.cpp - last.cpp2 - last.ei - preTax - afterTax),
    ytd: { gross: r(ytd.pensionable), taxableBenefits: 0, cpp: r(ytd.cpp), cpp2: r(ytd.cpp2), ei: r(ytd.ei) },
  };
}
