import type { Grade } from '@prisma/client';
import { rawPrisma } from '../prisma';
import { ON_THE_TEAM_NOW } from './homework';

/*
 * Demo physical measurements: four rounds, about three months apart, for every
 * player on a team this season — so the charts have a story to tell.
 *
 * Numbers follow each child's age and gender, improve over the rounds the way
 * training makes them improve, and wobble the way real children do: now and
 * then a sprint is slower or a jump lower than last time. Seeded from the
 * child's id, so the same child gets the same history every time.
 *
 * Only when the club has no measurements at all — a real testing day is never
 * mixed with these.
 */

/// Days before today of each round, oldest first.
const ROUNDS = [277, 187, 97, 7];

const GRADE_ORDER: Grade[] = ['GAN_HOVA', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10'];

function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

function ageOn(birthDate: Date | null, grade: Grade, on: Date): number {
  if (birthDate) return (on.getTime() - birthDate.getTime()) / (365.25 * 86_400_000);
  return 5.5 + GRADE_ORDER.indexOf(grade);
}

export async function ensureDemoFitness(): Promise<{ players: number; tests: number }> {
  if ((await rawPrisma.fitnessTest.count()) > 0) return { players: 0, tests: 0 };

  const children = await rawPrisma.child.findMany({
    where: { deletedAt: null, enrollments: { some: ON_THE_TEAM_NOW } },
    select: { id: true, birthDate: true, grade: true, gender: true },
  });

  const today = new Date();
  const data = [];

  for (const child of children) {
    const rand = seededRandom(child.id);
    const noise = (spread: number) => (rand() * 2 - 1) * spread;
    const girl = child.gender === 'FEMALE';

    // The child as they were at the first round, and how fast they move on.
    const firstDay = new Date(today.getTime() - ROUNDS[0] * 86_400_000);
    const age0 = Math.max(5, ageOn(child.birthDate, child.grade, firstDay));
    const a = age0 - 6;

    const talent = noise(0.08); // a few percent either side of the average child
    let height = (girl ? 115 + a * 5.1 : 116 + a * 5.8) + noise(5);
    height = Math.min(height, girl ? 168 : 186);
    const bmi = 15.4 + a * 0.5 + noise(1.6);
    let fat = (girl ? 21 : 16) + noise(4);
    let broad = (100 + a * 11) * (girl ? 0.9 : 1) * (1 + talent);
    let vertical = (18 + a * 3.2) * (girl ? 0.88 : 1) * (1 + talent);
    let sprint = Math.max(4.4, 7.4 - a * 0.22 + (girl ? 0.3 : 0)) * (1 - talent / 2);

    // Per round: growth, and what three months of training is worth to this child.
    const growthPerRound = (age0 < 11 ? 1.4 : age0 < 14 ? 1.8 : 1.0) + noise(0.4);
    const effort = 0.5 + rand(); // 0.5..1.5 — how much they put in

    for (const [i, daysAgo] of ROUNDS.entries()) {
      if (i > 0) {
        height += Math.max(0.2, growthPerRound);
        fat += -0.5 * effort + noise(1.1);
        broad *= 1 + 0.025 * effort + noise(0.03);
        vertical *= 1 + 0.03 * effort + noise(0.04);
        sprint *= 1 - 0.015 * effort + noise(0.018);
      }
      const weight = (bmi + i * 0.15 + noise(0.3)) * (height / 100) ** 2;

      data.push({
        childId: child.id,
        measuredAt: new Date(new Date(today.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00.000Z'),
        heightCm: r1(height),
        weightKg: r1(weight),
        bodyFatPct: r1(Math.min(35, Math.max(8, fat))),
        broadJumpCm: r1(broad),
        verticalJumpCm: r1(vertical),
        sprintSec: r2(sprint),
      });
    }
  }

  await rawPrisma.fitnessTest.createMany({ data, skipDuplicates: true });
  return { players: children.length, tests: data.length };
}
