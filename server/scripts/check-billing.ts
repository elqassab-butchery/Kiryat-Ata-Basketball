/**
 * Billing sanity checks — run with `npm run check:billing -w server`.
 *
 * Needs no database: it exercises the pure instalment maths, which is the part
 * of the system where an error costs the club real money.
 */
import { addMonths, buildInstallmentSchedule, deriveInstallmentStatus } from '../src/services/billing';

/// Local-date formatter. toISOString() would shift these back by the UTC offset.
function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let failures = 0;

function check(name: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    console.log(`ok   ${name}`);
    return;
  }
  failures += 1;
  console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
}

const seasonStart = new Date(2025, 8, 1); // 1 September 2025
const now = new Date(2025, 8, 1);

// --- the club default: 1200 annual + 50 registration, paid quarterly -------
const quarterly = buildInstallmentSchedule({
  totalAmount: 1250,
  registrationFee: 50,
  installmentCount: 4,
  intervalMonths: 3,
  seasonStart,
  now,
});

check('quarterly count', quarterly.length, 4);
check('quarterly sums to total', quarterly.reduce((s, i) => s + i.amount, 0), 1250);
check('first instalment carries the registration fee', quarterly[0].amount, 350);
check('later instalments even', [quarterly[1].amount, quarterly[2].amount, quarterly[3].amount], [300, 300, 300]);
check('due dates three months apart', quarterly.map((i) => ymd(i.dueDate)), [
  '2025-09-01',
  '2025-12-01',
  '2026-03-01',
  '2026-06-01',
]);

// --- paying in full -------------------------------------------------------
const full = buildInstallmentSchedule({
  totalAmount: 1250,
  registrationFee: 50,
  installmentCount: 1,
  intervalMonths: 3,
  seasonStart,
  now,
});
check('full plan is one payment', full.length, 1);
check('full plan amount', full[0].amount, 1250);

// --- rounding must never lose or invent agorot ----------------------------
const odd = buildInstallmentSchedule({
  totalAmount: 1000,
  registrationFee: 0,
  installmentCount: 3,
  intervalMonths: 3,
  seasonStart,
  now,
});
check('uneven split still sums exactly', odd.reduce((s, i) => s + i.amount, 0), 1000);
check('last instalment absorbs the remainder', odd.map((i) => i.amount), [333.33, 333.33, 333.34]);

// --- month-end must not roll into the next month --------------------------
check('31 Jan + 1 month = 28 Feb', ymd(addMonths(new Date(2025, 0, 31), 1)), '2025-02-28');
check('31 Jan + 3 months = 30 Apr', ymd(addMonths(new Date(2025, 0, 31), 3)), '2025-04-30');

// --- a family joining mid-season is not billed in the past ----------------
const late = buildInstallmentSchedule({
  totalAmount: 400,
  registrationFee: 0,
  installmentCount: 2,
  intervalMonths: 3,
  seasonStart: new Date(2025, 8, 1),
  now: new Date(2025, 10, 15),
});
check('late signup starts today', ymd(late[0].dueDate), '2025-11-15');
check('late signup second payment', ymd(late[1].dueDate), '2026-02-15');

// --- status derivation ----------------------------------------------------
const past = new Date(2020, 0, 1);
const future = new Date(2099, 0, 1);
check('fully paid', deriveInstallmentStatus(300, 300, past), 'PAID');
check('partially paid', deriveInstallmentStatus(300, 100, future), 'PARTIALLY_PAID');
check('unpaid and past due', deriveInstallmentStatus(300, 0, past), 'OVERDUE');
check('unpaid and upcoming', deriveInstallmentStatus(300, 0, future), 'PENDING');
check('float tolerance closes the instalment', deriveInstallmentStatus(333.34, 333.3399, future), 'PAID');

console.log(failures === 0 ? '\nAll billing checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
