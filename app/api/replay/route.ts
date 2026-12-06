import { NextRequest, NextResponse } from 'next/server';
import { getContainer, ensureContainer, getActiveSessionId } from '@/lib/cosmos';
import { requireMember } from '@/lib/auth';
import { getClientIp, checkRateLimit } from '@/lib/rateLimit';
import { isFlagOn } from '@/lib/flags';
import { APP_NAME } from '@/lib/brand';
import { resolveGroupId } from '@/lib/groupContext';
import { groupScope } from '@/lib/groupScope';
import { readGroup } from '@/lib/groups';
import { readGearOrNull } from '@/lib/racketFitInput';
import { ensureCatalogSeeded } from '@/lib/catalogSeed';
import { activeRacket, currentString, stringOn } from '@/lib/activeRacket';
import { normalizeBirdUsages, splitBirdDocs, totalTubes, type BirdDoc } from '@/lib/birdUsages';
import { strungAtOf } from '@/lib/stringStockMath';
import { lastStrungFromJobs } from '@/lib/restring';
import { readStringCatalog } from '@/lib/stringStock';
import { catalogStringIndex, seasonStrings } from '@/lib/replayStrings';
import { getCanonicalLevel } from '@/lib/levelStore';
import { normalizeStatsPrivacy, isComparisonRevealed } from '@/lib/statsPrivacy';
import {
  replaySeasonFor,
  seasonSessions,
  isOwnRow,
  attended,
  hoursRead,
  regularCandidates,
  clubShuttles,
  clubShuttleName,
  courtRead,
  vancouverYear,
  type ReplayData,
  type ReplayRacket,
  type ReplayString,
  type SeasonRow,
  type SeasonSession,
  type Regular,
} from '@/lib/replaySeason';
import type { CatalogItem, Member, Session, StringingJob } from '@/lib/types';

/**
 * BPM Replay: the caller's own year on court in this club
 * (`docs/plans/season-wrapped.md`). Members only, and only ever the caller:
 * there is no `?name=`, so nobody reads another member's year.
 *
 * Off the flag it 404s, so the season read cannot be reached with the Home
 * card hidden. Outside the Replay weeks (December, January) it answers
 * `{ replay: null }`, and so does a member with no night played this season.
 *
 * Every number is worked out in `lib/replaySeason.ts`; this file only reads.
 * A read that fails for one screen drops that screen, never the story; a read
 * that fails for the nights themselves answers 503 `read_failed`, because a
 * story that says "no nights" for a broken database is the lying empty state.
 */

export const dynamic = 'force-dynamic';

const REGULARS_SHOWN = 2;
/** How far down the co-attendance list to look for people who said yes to being named. */
const REGULARS_ASKED = 12;

export async function GET(req: NextRequest) {
  if (!isFlagOn('NEXT_PUBLIC_FLAG_REPLAY')) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const ip = getClientIp(req);
  if (!checkRateLimit(`replay:${ip}`, 20, 60 * 1000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  const gate = await requireMember(req);
  if (!gate.ok) return gate.response;
  const { memberId, name } = gate.member;

  const now = new Date();
  const season = replaySeasonFor(now);
  if (season === null) return NextResponse.json({ replay: null });

  const groupId = resolveGroupId(req);
  const scope = groupScope(groupId);

  // The nights, and who was on court each night. Fails loud.
  let sessions: SeasonSession[];
  let rows: SeasonRow[];
  try {
    type SessionRow = Pick<Session, 'id' | 'datetime' | 'endDatetime' | 'birdUsage' | 'birdUsages'>;
    const raw = await scope.query<SessionRow>('sessions', {
      select: 'c.id, c.datetime, c.endDatetime, c.birdUsage, c.birdUsages',
    });
    sessions = seasonSessions(raw, season, now).map((s) => {
      const usages = normalizeBirdUsages(s);
      return {
        id: s.id,
        datetime: s.datetime,
        endDatetime: s.endDatetime,
        tubes: usages.length > 0 ? totalTubes(usages) : null,
      };
    });
    if (sessions.length === 0) return NextResponse.json({ replay: null });
    const ids = new Set(sessions.map((s) => s.id));
    const params = sessions.map((s, i) => ({ name: `@season${i}`, value: s.id }));
    const found = await scope.query<SeasonRow>('players', {
      select: 'c.sessionId, c.name, c.memberId, c.guestOf, c.removed, c.waitlisted',
      where: `c.sessionId IN (${params.map((p) => p.name).join(',')})`,
      params,
    });
    // The mock store ignores IN; this keeps the rows to the season either way.
    rows = found.filter((r) => ids.has(r.sessionId));
  } catch (error) {
    console.error('GET replay: nights read failed', error);
    return NextResponse.json({ error: 'read_failed' }, { status: 503 });
  }

  const myNights = new Set(rows.filter((r) => attended(r) && isOwnRow(r, memberId, name)).map((r) => r.sessionId));
  if (myNights.size === 0) return NextResponse.json({ replay: null });
  const mine = sessions.filter((s) => myNights.has(s.id));

  const [club, regulars, racket, purchases, court, next] = await Promise.all([
    readGroup(groupId).then((g) => g?.name ?? null).catch(() => null),
    consentingRegulars(regularCandidates(rows, myNights, memberId)),
    racketRead(memberId, groupId, season),
    scope.query<BirdDoc>('birds', {}).then((docs) => splitBirdDocs(docs).purchases).catch(() => []),
    courtFor(memberId, name, groupId),
    nextNight(groupId, now),
  ]);

  const shuttles = clubShuttles(sessions, rows, myNights);
  const replay: ReplayData = {
    season,
    club: club ?? APP_NAME,
    name,
    hours: hoursRead(mine),
    regulars,
    racket,
    shuttles: shuttles ? { ...shuttles, clubShuttle: clubShuttleName(purchases, season) } : null,
    court,
    next,
  };
  return NextResponse.json({ replay });
}

/**
 * The people the member was on court with most, kept only if they said yes to
 * club comparison: a line that names someone needs their consent too
 * (the plan's two-sided rule). Fails closed: an unreadable member is skipped.
 */
async function consentingRegulars(candidates: Regular[]): Promise<Regular[]> {
  const out: Regular[] = [];
  for (const c of candidates.slice(0, REGULARS_ASKED)) {
    if (out.length >= REGULARS_SHOWN) break;
    try {
      const { resource } = await getContainer('members').item(c.memberId, c.memberId).read();
      const m = resource as Member | undefined;
      if (m && m.active === true && isComparisonRevealed(normalizeStatsPrivacy(m.statsPrivacy))) out.push(c);
    } catch {
      /* skipped */
    }
  }
  return out;
}

async function catalogRow(id: string | null | undefined, category: 'racket' | 'string'): Promise<CatalogItem | null> {
  if (!id) return null;
  try {
    await ensureCatalogSeeded();
    const { resource } = await getContainer('equipmentCatalog').item(id, category).read();
    return (resource as CatalogItem | undefined) ?? null;
  } catch {
    return null;
  }
}

function attr(row: CatalogItem | null, key: string): string | null {
  const v = row?.attributes?.[key];
  return typeof v === 'string' && v.trim() ? v : null;
}

function rating(row: CatalogItem | null, key: string): number | null {
  const v = Number(row?.attributes?.[key]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

async function racketRead(memberId: string, groupId: string, season: number): Promise<ReplayRacket | null> {
  try {
    const gear = await readGearOrNull(memberId);
    const racket = activeRacket(gear);
    if (!racket) return null;
    const str = stringOn(gear, racket) ?? currentString(gear);
    const [racketRow, stringRow] = await Promise.all([catalogRow(racket.catalogId, 'racket'), catalogRow(str?.catalogId, 'string')]);

    let strungThisSeason = 0;
    let lastStrungAt: string | null = null;
    let jobs: StringingJob[] = [];
    try {
      jobs = (
        await groupScope(groupId).query<StringingJob>('stringingJobs', {
          where: 'c.memberId = @memberId',
          params: [{ name: '@memberId', value: memberId }],
          partitionKey: memberId,
        })
      ).filter((j) => j.memberId === memberId && !j.cancelledAt);
      strungThisSeason = jobs.filter((j) => {
        const at = strungAtOf(j);
        return at ? vancouverYear(at) === season : false;
      }).length;
      lastStrungAt = lastStrungFromJobs(jobs);
    } catch {
      /* the bench line drops; the card does not */
    }

    return {
      catalogId: racket.catalogId ?? null,
      brand: racketRow?.brand ?? null,
      model: racketRow?.model ?? racket.label,
      playStyle: attr(racketRow, 'playStyle'),
      balance: attr(racketRow, 'balance') ?? racket.feel?.balance ?? null,
      flex: attr(racketRow, 'flex') ?? racket.feel?.flex ?? null,
      weight: attr(racketRow, 'weight') ?? racket.feel?.weight ?? null,
      string: str
        ? {
            catalogId: str.catalogId ?? null,
            label: stringRow ? `${stringRow.brand} ${stringRow.model}` : str.label,
            tensionLbs: typeof str.tensionLbs === 'number' ? str.tensionLbs : null,
            ratings: {
              repulsion: rating(stringRow, 'repulsion'),
              control: rating(stringRow, 'control'),
              durability: rating(stringRow, 'durability'),
              sound: rating(stringRow, 'hittingSound'),
            },
          }
        : null,
      strungThisSeason,
      lastStrungAt,
      strings: await stringsOfSeason(jobs, season, str),
    };
  } catch {
    return null;
  }
}

/** One card per string the member played this season; the pack keeps its racket card if the catalog cannot be read. */
async function stringsOfSeason(
  jobs: StringingJob[],
  season: number,
  str: { catalogId?: string | null; label: string; tensionLbs?: number | null } | null | undefined,
): Promise<ReplayString[]> {
  try {
    const byId = await readStringCatalog();
    return seasonStrings(jobs, season, str ?? null, { byId, byName: catalogStringIndex(byId.values()) });
  } catch {
    return seasonStrings(jobs, season, str ?? null, { byId: new Map(), byName: new Map() });
  }
}

async function courtFor(memberId: string, name: string, groupId: string) {
  try {
    await ensureContainer('assessments', '/memberId');
    const { resources } = await getContainer('assessments')
      .items.query({
        query: 'SELECT c.memberId, c.takenAt, c.ratings FROM c WHERE c.memberId = @memberId',
        parameters: [{ name: '@memberId', value: memberId }],
      })
      .fetchAll();
    const latest = (resources as { memberId?: string; takenAt?: string; ratings?: { skillKey: string; value: number }[] }[])
      .filter((r) => r.memberId === memberId && typeof r.takenAt === 'string')
      .sort((a, b) => (b.takenAt ?? '').localeCompare(a.takenAt ?? ''))[0];
    if (!latest) return null;
    let direction: 'above' | 'below' | null = null;
    try {
      direction = (await getCanonicalLevel({ memberId, name }, groupId)).blindSpot?.direction ?? null;
    } catch {
      direction = null;
    }
    return courtRead(latest.ratings, direction);
  } catch {
    return null;
  }
}

async function nextNight(groupId: string, now: Date): Promise<ReplayData['next']> {
  try {
    const id = await getActiveSessionId(groupId);
    if (!id) return null;
    const s = await groupScope(groupId).read<Session>('sessions', id, id);
    if (!s?.datetime || new Date(s.datetime).getTime() <= now.getTime()) return null;
    return { datetime: s.datetime, signupOpen: s.signupOpen !== false };
  } catch {
    return null;
  }
}
