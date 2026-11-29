import zlib from 'zlib';
import { rawPrisma } from '../prisma';
import { formatLocalPhone } from '../lib/phone';
import { ON_THE_TEAM } from './enrolment';

/*
 * Demo signed registration forms (טופס רישום אישי).
 *
 * On the demo site, about two families in three have signed the season's
 * form for their children: every declaration agreed, a valid-looking ID
 * number, and a drawn signature, so the admin's forms screen has signed and
 * unsigned families side by side and "view the form and signature" has
 * something to show.
 *
 * The demo parent (050-222-0001) has exactly one child signed and one not, so
 * the parent's side shows both a signed form to look at and one to fill in.
 *
 * Runs once: a SiteSetting flag records it, and only children with no form
 * this season are touched, so nothing a real parent signed is ever replaced.
 */

const FLAG = 'demo.signedForms.v1';
const DEMO_PARENT_PHONE = '+972502220001';

// ---------------------------------------------------------------------------
// A tiny PNG encoder — enough to draw a signature without a canvas package.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // no filter
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/// A repeatable pseudo-random sequence, so each parent always signs the same way.
function seeded(text: string) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/**
 * A handwritten-looking signature: a run of joined loops of varying height,
 * slanted, ending in an underline flourish. Dark blue ink on transparent,
 * anti-aliased by stamping soft discs along the stroke.
 */
export function signaturePng(name: string): string {
  const W = 360;
  const H = 120;
  const px = new Uint8Array(W * H * 4);
  const rand = seeded(name);
  const ink = [24, 40, 110];

  const dot = (cx: number, cy: number, r: number) => {
    for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
      for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const d = Math.hypot(x - cx, y - cy);
        const a = Math.max(0, Math.min(1, r + 0.5 - d));
        if (a <= 0) continue;
        const i = (y * W + x) * 4;
        px[i] = ink[0];
        px[i + 1] = ink[1];
        px[i + 2] = ink[2];
        px[i + 3] = Math.max(px[i + 3], Math.round(a * 255));
      }
    }
  };

  const stroke = (points: [number, number][]) => {
    for (let k = 1; k < points.length; k++) {
      const [x0, y0] = points[k - 1];
      const [x1, y1] = points[k];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        // Thinner on fast stretches, like a pen.
        dot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 1.3 + 0.5 * Math.sin((k + t) / 7));
      }
    }
  };

  // The name: joined loops.
  const loops = 5 + Math.floor(rand() * 4);
  const pts: [number, number][] = [];
  let x = 26 + rand() * 12;
  const base = 74 + rand() * 6;
  // Baseline drifts up as the hand moves right, as real signatures do.
  const drift = -0.04 - rand() * 0.08;
  for (let l = 0; l < loops; l++) {
    // A big opening letter, then a mix of short and tall strokes.
    const tall = l === 0 ? 48 + rand() * 14 : rand() < 0.35 ? 26 + rand() * 20 : 8 + rand() * 14;
    const width = l === 0 ? 22 + rand() * 10 : 9 + rand() * 22;
    const lean = 0.35 + rand() * 0.3;
    const wobble = 3 + rand() * 7;
    for (let s = 0; s <= 28; s++) {
      const a = (s / 28) * Math.PI * 2;
      const lift = (1 - Math.cos(a)) * 0.5 * tall;
      const px0 = x + (s / 28) * width + Math.sin(a) * wobble + lift * lean;
      pts.push([px0, base + (px0 - 26) * drift - lift]);
    }
    x += width + 1 + rand() * 4;
    if (l > 0 && rand() < 0.22) x += 12; // a gap between first and last name
  }
  stroke(pts);

  // The underline flourish, sweeping back under the name.
  const end = pts[pts.length - 1];
  const flourish: [number, number][] = [];
  for (let s = 0; s <= 60; s++) {
    const t = s / 60;
    flourish.push([end[0] - t * (end[0] - 30) + Math.sin(t * Math.PI) * 10, base + 10 + Math.sin(t * Math.PI) * 12 - t * 4]);
  }
  stroke(flourish);

  return `data:image/png;base64,${encodePng(W, H, px).toString('base64')}`;
}

/// A nine-digit number that passes the Israeli ID check digit.
function demoIdNumber(seed: string): string {
  const rand = seeded(`id:${seed}`);
  const digits = Array.from({ length: 8 }, (_, i) => (i === 0 ? 2 + Math.floor(rand() * 4) : Math.floor(rand() * 10)));
  const sum = digits.reduce((acc, d, i) => {
    const step = d * ((i % 2) + 1);
    return acc + (step > 9 ? step - 9 : step);
  }, 0);
  return [...digits, (10 - (sum % 10)) % 10].join('');
}

export async function ensureDemoSignedForms(): Promise<{ signed: number }> {
  if (await rawPrisma.siteSetting.findUnique({ where: { key: FLAG }, select: { key: true } })) return { signed: 0 };

  const seasons = await rawPrisma.season.findMany({ where: { isActive: true }, select: { id: true } });
  let signed = 0;
  const now = Date.now();

  for (const season of seasons) {
    const enrolments = await rawPrisma.enrollment.findMany({
      where: { ...ON_THE_TEAM, seasonId: season.id },
      orderBy: [{ child: { lastName: 'asc' } }, { child: { firstName: 'asc' } }],
      select: {
        child: {
          select: {
            id: true,
            firstName: true,
            parent: { select: { id: true, fullName: true, phone: true, secondaryPhone: true, email: true } },
            consents: { where: { seasonId: season.id, type: 'REGISTRATION_FORM' }, select: { id: true } },
          },
        },
      },
    });

    const seen = new Set<string>();
    const demoFamilyChildren = enrolments.filter((e) => e.child.parent.phone === DEMO_PARENT_PHONE).map((e) => e.child.id);

    for (const [index, { child }] of enrolments.entries()) {
      if (seen.has(child.id) || child.consents.length > 0) continue;
      seen.add(child.id);

      const parent = child.parent;
      const isDemoFamily = parent.phone === DEMO_PARENT_PHONE;
      // The demo family: the first child signed, the rest left to fill in.
      // Everyone else: about two in three, spread through the list.
      const sign = isDemoFamily ? child.id === demoFamilyChildren[0] : seeded(child.id)() < 0.66;
      if (!sign) continue;

      const rand = seeded(`${child.id}:${index}`);
      const daysAgo = 3 + Math.floor(rand() * 70);
      const email = parent.email?.split(',')[0]?.trim() ?? '';

      await rawPrisma.consent.create({
        data: {
          userId: parent.id,
          childId: child.id,
          seasonId: season.id,
          type: 'REGISTRATION_FORM',
          signedName: parent.fullName,
          acceptedAt: new Date(now - daysAgo * 24 * 60 * 60 * 1000 - Math.floor(rand() * 10) * 60 * 60 * 1000),
          answers: {
            school: ['בית ספר אלונים', 'בית ספר הרי"ף', 'בית ספר רמז', 'בית ספר יבנה', 'בית ספר נעמי שמר'][Math.floor(rand() * 5)],
            parentName: parent.fullName,
            phone: formatLocalPhone(parent.phone),
            secondaryPhone: parent.secondaryPhone ? formatLocalPhone(parent.secondaryPhone) : '',
            email,
            healthDeclared: true,
            mediaConsent: rand() < 0.85,
            insuranceAcknowledged: true,
            refundPolicyAcknowledged: true,
            parentIdNumber: demoIdNumber(parent.id),
            signatureImage: signaturePng(parent.fullName),
            demo: true,
          },
        },
      });
      signed++;
    }
  }

  await rawPrisma.siteSetting.create({ data: { key: FLAG, value: { signed, at: new Date().toISOString() } } });
  return { signed };
}
