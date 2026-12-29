import { describe, expect, it } from 'vitest';
import {
  alertsQuiet, budgetLevels, budgetNews, largePurchaseThreshold, overdueReimbursements, renderAlertsQuiet,
  budgetForecasts, forecastNote, projectTotal, renderBudget, renderLargePurchase, renderReimbursements, renderSubscriptions, renderWeekly, subscriptionChanges, wantsEmail,
} from './notices';

import { wantsEmail as appWants } from '../../src/lib/emailPrefs';
import { projectTotal as appProject } from '../../src/lib/forecast';

const URL = 'https://example.test/';
const DAY = 86_400_000;

describe('wantsEmail', () => {
  it('gives the same answer as the app’s copy, for every email and setting', () => {
    const kinds = ['summary', 'statementEnded', 'largePurchase', 'budget', 'weekly', 'subscriptions', 'reimbursements', 'alertsStopped'] as const;
    const people = [undefined, {}, { summary: true, weekly: true }, { summary: false, alertsStopped: false, statementEnded: true }];
    const households = [{}, { summaryEmail: true }, { cycleReminder: false }, { summaryEmail: true, cycleReminder: false }];
    for (const kind of kinds) for (const p of people) for (const h of households) {
      expect(wantsEmail(kind, p, h)).toBe(appWants(kind, p, h));
    }
  });

  it('follows the person’s own choice first', () => {
    expect(wantsEmail('summary', { summary: false }, { summaryEmail: true })).toBe(false);
    expect(wantsEmail('weekly', { weekly: true }, {})).toBe(true);
  });

  it('keeps the old household switches until someone chooses', () => {
    expect(wantsEmail('summary', undefined, { summaryEmail: true })).toBe(true);
    expect(wantsEmail('summary', {}, {})).toBe(false);
    expect(wantsEmail('statementEnded', undefined, {})).toBe(true);
    expect(wantsEmail('statementEnded', undefined, { cycleReminder: false })).toBe(false);
  });

  it('warns about stopped alerts by default, and leaves the new ones off', () => {
    expect(wantsEmail('alertsStopped', undefined, {})).toBe(true);
    for (const k of ['largePurchase', 'budget', 'weekly', 'subscriptions', 'reimbursements'] as const) {
      expect(wantsEmail(k, undefined, { summaryEmail: true })).toBe(false);
    }
  });
});

describe('large purchase', () => {
  it('uses $250 until the household picks an amount', () => {
    expect(largePurchaseThreshold(undefined)).toBe(250);
    expect(largePurchaseThreshold(0)).toBe(250);
    expect(largePurchaseThreshold(500)).toBe(500);
  });

  it('says how much, where and whose card', () => {
    const mail = renderLargePurchase({ store: 'HARDWARE #9 TOWN ON', amount: 1234.5, date: '2026-05-04', cardholder: 'Alex', category: 'Shopping - Home' }, URL);
    expect(mail.subject).toBe('$1,234.50 at Hardware Town ON');
    expect(mail.text).toContain('Card: Alex');
    expect(mail.text).toContain('When: May 4');
  });
});

describe('budget warnings', () => {
  const group = (c: string) => (c === 'Restaurants & Dining' ? 'Food & Dining' : c);
  const txns = [
    { category: 'Restaurants & Dining', amount: 300 },
    { category: 'Restaurants & Dining', amount: 100, reimbursed: true },
    { category: 'Restaurants & Dining', amount: 100, partialPayAmount: 40 },
    { category: 'Groceries', amount: 450 },
    { category: 'Groceries', amount: 50, isCredit: true },
  ];

  it('counts what was paid, by category or by group', () => {
    const lines = budgetLevels([{ category: 'Food & Dining', monthlyAmount: 400 }, { category: 'Groceries', monthlyAmount: 400 }, { category: 'Pets', monthlyAmount: 100 }], txns, group);
    expect(lines).toEqual([
      { category: 'Food & Dining', spent: 340, limit: 400, level: 80 },
      { category: 'Groceries', spent: 450, limit: 400, level: 100 },
      { category: 'Pets', spent: 0, limit: 100, level: 0 },
    ]);
  });

  it('warns once at 80% and once more at 100%', () => {
    const lines = budgetLevels([{ category: 'Groceries', monthlyAmount: 400 }], txns, group);
    expect(budgetNews(lines, {})).toHaveLength(1);
    expect(budgetNews(lines, { Groceries: 80 })).toHaveLength(1);
    expect(budgetNews(lines, { Groceries: 100 })).toHaveLength(0);
  });

  it('names the budget when there is one', () => {
    expect(renderBudget([{ category: 'Groceries', spent: 450, limit: 400, level: 100 }], 5, URL).subject).toBe('Groceries is over its budget');
    expect(renderBudget([{ category: 'Pets', spent: 85, limit: 100, level: 80 }], 1, URL).text).toContain('1 day left');
  });
});

describe('weekly check-in', () => {
  it('gives the week, the pace and what needs a look', () => {
    const mail = renderWeekly({
      from: '2026-05-03', to: '2026-05-09', spent: 412.5, purchases: 9,
      top: [{ name: 'Groceries', total: 200 }], pace: { spent: 1500, usualByNow: 1200, daysLeft: 10 }, toReview: 3,
    }, URL);
    expect(mail.subject).toBe('Your week: $412.50');
    expect(mail.text).toContain('$300.00 ahead of a usual month.');
    expect(mail.text).toContain('3 purchases to review.');
  });
});

describe('subscription changes', () => {
  const month = (i: number, lines: [string, number][]) => lines.map(([description, amount]) => ({ description, amount, transDate: `2026-0${i + 1}-10` }));

  it('spots a price increase in the newest statement', () => {
    const periods = [0, 1, 2, 3].map((i) => month(i, [['STREAM PLUS', i === 3 ? 22.99 : 18.99]]));
    expect(subscriptionChanges(periods)).toEqual([{ name: 'Stream Plus', kind: 'up', amount: 22.99, previous: 18.99 }]);
  });

  it('spots a new one, seen in the last two statements only', () => {
    const periods = [0, 1, 2, 3].map((i) => month(i, i >= 2 ? [['NEW APP', 9.99]] : []));
    expect(subscriptionChanges(periods)).toEqual([{ name: 'New App', kind: 'new', amount: 9.99 }]);
  });

  it('spots one that stopped, once', () => {
    const periods = [0, 1, 2, 3, 4].map((i) => month(i, i <= 2 ? [['GYM CLUB', 45]] : []));
    expect(subscriptionChanges(periods)).toEqual([{ name: 'Gym Club', kind: 'stopped', amount: 45 }]);
    const later = [...periods, month(5, [])];
    expect(subscriptionChanges(later)).toEqual([]);
  });

  it('leaves steady charges and everyday shopping alone', () => {
    const periods = [0, 1, 2, 3].map((i) => month(i, [['STREAM PLUS', 18.99], ['GROCER', 40 + i * 30], ['GROCER', 55], ['GROCER', 61]]));
    expect(subscriptionChanges(periods)).toEqual([]);
  });

  it('writes one line per change', () => {
    const mail = renderSubscriptions([{ name: 'Stream Plus', kind: 'up', amount: 22.99, previous: 18.99 }], URL);
    expect(mail.subject).toBe('A monthly charge changed: Stream Plus');
    expect(mail.text).toContain('Stream Plus: $18.99 → $22.99');
  });
});

describe('money expected back', () => {
  it('lists what has waited two weeks or more, oldest first', () => {
    const items = [
      { description: 'A', amount: 10, transDate: '2026-05-01', pendingSince: '2026-05-20' },
      { description: 'B', amount: 20, transDate: '2026-04-01' },
      { description: 'C', amount: 30, transDate: '2026-05-25' },
    ];
    expect(overdueReimbursements(items, '2026-06-03').map((t) => t.description)).toEqual(['B', 'A']);
  });

  it('adds up what is owed', () => {
    const mail = renderReimbursements([{ description: 'SHOP', amount: 20, transDate: '2026-04-01' }, { description: 'CAFE', amount: 5.5, transDate: '2026-04-02' }], URL);
    expect(mail.subject).toBe('Still waiting on $25.50 from 2 purchases');
  });
});

describe('alerts stopped', () => {
  const now = Date.UTC(2026, 5, 10);

  it('speaks up after 5 quiet days, once', () => {
    const last = now - 6 * DAY;
    expect(alertsQuiet({ connectedAt: now - 30 * DAY, lastReceivedAt: last }, now)).toBe(last);
    expect(alertsQuiet({ connectedAt: now - 30 * DAY, lastReceivedAt: last, quietWarnedFor: last }, now)).toBeNull();
    expect(alertsQuiet({ connectedAt: now - 30 * DAY, lastReceivedAt: now - 2 * DAY }, now)).toBeNull();
  });

  it('stays quiet when alerts are off or never set up', () => {
    expect(alertsQuiet({}, now)).toBeNull();
    expect(alertsQuiet({ connectedAt: now - 30 * DAY, off: true }, now)).toBeNull();
  });

  it('counts the days', () => {
    expect(renderAlertsQuiet(now - 6 * DAY, '2026-06-10', URL).text).toContain('for 6 days');
  });
});

describe('month-end forecast', () => {
  it('projects the same way as the app', () => {
    for (const [spent, daysIn, days] of [[300, 6, 30], [300, 7, 30], [1234.56, 18, 31], [900, 40, 30], [0, 12, 30]]) {
      expect(projectTotal(spent, daysIn, days)).toBe(appProject(spent, daysIn, days));
    }
  });
  it('names the budgets heading over, two at most', () => {
    const lines = [
      { category: 'Dining Out', spent: 260, limit: 400, level: 0 as const },
      { category: 'Groceries', spent: 300, limit: 650, level: 0 as const },
      { category: 'Pets', spent: 90, limit: 100, level: 80 as const },
      { category: 'Gas', spent: 120, limit: 150, level: 80 as const },
    ];
    const f = budgetForecasts(lines, 15, 30);
    expect(f.map((x) => x.category)).toEqual(['Dining Out', 'Gas', 'Pets']);
    expect(forecastNote(f)).toBe('At this pace: Dining Out is heading for about $520 of $400; Gas is heading for about $240 of $150. 1 more budget is heading over too.');
  });
  it('adds the projection to the weekly check-in and the budget warning', () => {
    const weekly = renderWeekly({
      from: '2026-05-03', to: '2026-05-09', spent: 100, purchases: 2, top: [],
      pace: { spent: 1500, usualByNow: 1200, daysLeft: 10, projected: 2250 },
      forecasts: [{ category: 'Dining Out', spent: 260, projected: 520, limit: 400 }], toReview: 0,
    }, URL);
    expect(weekly.text).toContain('At this pace, by the end: $2,250.00');
    expect(weekly.text).toContain('Dining Out is heading for about $520 of $400');
    const budget = renderBudget([{ category: 'Pets', spent: 90, limit: 100, level: 80 }], 12, URL,
      [{ category: 'Pets', spent: 90, projected: 180, limit: 100 }, { category: 'Gas', spent: 1, projected: 999, limit: 10 }]);
    expect(budget.text).toContain('Pets is heading for about $180 of $100');
    expect(budget.text).not.toContain('Gas');
  });
});
