import { CosmosClient, Container } from '@azure/cosmos';
import { randomBytes, scryptSync } from 'node:crypto';
import equipmentCatalogSeed from '../scripts/data/equipment-catalog.json';
import { scoreAssessment, placePhase, SKILLS } from './assessment';
import { defaultMaxPlayers } from './defaults';
import { matchesGroup, queryToleratesUnstamped, groupDocId, BPM_GROUP_ID } from './groupScope';
import { pkOf, type ContainerName } from './containers';

// ---------------------------------------------------------------------------
// In-memory mock — used when COSMOS_CONNECTION_STRING is not set (local dev)
// Stored on `global` so Next.js HMR doesn't wipe it between reloads.
// ---------------------------------------------------------------------------
const g = global as typeof globalThis & {
  _mockStore?: Record<string, Record<string, unknown>[]>;
  _devAdminSeeded?: boolean;
  _devScenarioSeeded?: boolean;
};
if (!g._mockStore) g._mockStore = {};
const mockStore = g._mockStore;

/**
 * Dev-only admin seed for headless audits (#68).
 *
 * Set `SEED_DEV_ADMIN=Name:NNNN` (e.g. `SEED_DEV_ADMIN=Grant:1130`) when
 * starting the dev server with no `COSMOS_CONNECTION_STRING`. On first
 * access to the mock `members` container, this seeds a single admin
 * member with the given PIN hashed via the same scrypt params as
 * `lib/recoveryHash.ts`, so `POST /api/admin` works without going
 * through the player-signup chicken-and-egg.
 *
 * Idempotent across HMR reloads (the `_devAdminSeeded` flag lives on
 * `global` alongside the mock store).
 *
 * Refuses to fire when real Cosmos is configured — the seed is a
 * development affordance, not a production migration.
 */
/**
 * A dev group and its roster, so a local run looks like a backfilled one.
 *
 * The dev seeds already stamp `groupId` on the rows they write, but a stamped
 * row with no `groups/bpm` doc and no memberships is a HALF-migrated
 * deployment — a state production is never meant to sit in. Turning the flag
 * on against it made every roster empty and every admin a 401, which reads as
 * a broken feature rather than as missing seed data. So the seeds write what
 * the backfill would have: the group doc, one active membership per Member,
 * and the name reservation each membership implies.
 *
 * Mock store only, like everything else here, and idempotent — both seeders
 * call it and either may run first.
 */
function seedDevGroupMembership(
  member: { id: string; name: string; role?: string },
  createdAt: string,
  opts: { owner?: boolean } = {},
) {
  mockStore.groups ??= [];
  let group = mockStore.groups.find((r) => r.id === BPM_GROUP_ID);
  if (!group) {
    group = {
      id: BPM_GROUP_ID,
      // DATA, NOT BRAND — deliberately not `APP_NAME`. This is group #1's own
      // club name, and renaming the product must never silently rename Grant's
      // club. Same reasoning as `lib/groupBackfill.ts`'s group creation.
      name: 'BPM Core',
      sport: 'badminton',
      ownerMemberId: member.id,
      createdAt,
      createdBy: member.id,
      settings: { skipDates: [], maxPlayers: 12 },
    };
    mockStore.groups.push(group);
  }
  // WHO OWNS THE DEV GROUP MUST NOT DEPEND ON WHICH CONTAINER WAS TOUCHED
  // FIRST. The scenario seeder fires on `sessions` as well as `members`, so an
  // app whose first read is `/api/session` seeded the roster before the admin
  // and left a fixture player owning the group — which changes what
  // `reassignOwnership` and `removeFromRoster` do, for no reason anybody chose.
  // The `SEED_DEV_ADMIN` member claims ownership whenever it is seeded, in
  // either order.
  if (opts.owner) {
    group.ownerMemberId = member.id;
    group.createdBy = member.id;
  }
  mockStore.memberships ??= [];
  const id = `${BPM_GROUP_ID}:${member.id}`;
  const nameLower = member.name.trim().toLowerCase();
  const owner = (group as { ownerMemberId?: string }).ownerMemberId;
  const role = owner === member.id ? 'owner' : member.role === 'admin' ? 'admin' : 'member';
  const existingRow = mockStore.memberships.find((r) => r.id === id);
  if (existingRow) {
    // A re-seed in the other order: the row is there, the role may be stale.
    existingRow.role = role;
  } else {
    mockStore.memberships.push({
      id,
      groupId: BPM_GROUP_ID,
      memberId: member.id,
      name: member.name,
      nameLower,
      role,
      status: 'active',
      joinedAt: createdAt,
      joinedVia: 'backfill',
    });
  }
  // Whoever held owner before this seed took it over stops being one.
  if (opts.owner) {
    for (const r of mockStore.memberships) {
      if (r.groupId === BPM_GROUP_ID && r.role === 'owner' && r.memberId !== member.id) r.role = 'admin';
    }
  }
  const reservation = `${BPM_GROUP_ID}:name:${nameLower}`;
  if (!mockStore.memberships.find((r) => r.id === reservation)) {
    mockStore.memberships.push({ id: reservation, groupId: BPM_GROUP_ID, kind: 'name', memberId: member.id, nameLower });
  }
}

function seedDevAdminIfRequested(containerName: string) {
  if (containerName !== 'members') return;
  if (g._devAdminSeeded) return;
  if (process.env.COSMOS_CONNECTION_STRING) return;
  const spec = process.env.SEED_DEV_ADMIN;
  if (!spec) return;

  const [name, pin] = spec.split(':');
  if (!name || !pin || !/^[0-9]{4}$/.test(pin)) {
    console.warn(
      '[dev] SEED_DEV_ADMIN format invalid — expected "Name:NNNN" with a 4-digit PIN. ' +
        `Got "${spec}". Skipping admin seed.`,
    );
    g._devAdminSeeded = true;
    return;
  }

  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 });
  mockStore.members ??= [];
  const adminCreatedAt = new Date().toISOString();
  mockStore.members.push({
    id: 'dev-admin-seed',
    name,
    role: 'admin',
    active: true,
    sessionCount: 0,
    createdAt: adminCreatedAt,
    pinHash: `${salt.toString('hex')}:${hash.toString('hex')}`,
  });
  // The seeded admin OWNS the dev group, so `POST /api/admin` admits them with
  // the flag on — where `Member.role` is not what admits an admin any more.
  seedDevGroupMembership({ id: 'dev-admin-seed', name, role: 'admin' }, adminCreatedAt, { owner: true });
  g._devAdminSeeded = true;
  console.warn(
    `[dev] SEED_DEV_ADMIN: seeded admin member "${name}" with the given PIN ` +
      '(mock store only — not for production use).',
  );
}

/**
 * Dev-only scenario seed for end-to-end testing of the signup → settle →
 * cover flow without touching real Cosmos data.
 *
 * Set `SEED_DEV_SCENARIO=fresh-thursday` to seed:
 *   - one active session 48h in the future (signupOpen: true, deadline 24h out)
 *   - the active-session-pointer document
 *   - 6 invite-list members named after famous badminton players, covering
 *     all three sign-up modes:
 *       Lin     (PIN 2468, email lin@example.com) → sign-in flow, and
 *               "Forgot your PIN?" (the emailed code prints in the
 *               dev server's terminal when there is no SMTP)
 *       Viktor  (no PIN)   → create-account flow
 *       Carolina, Akane, Kento, Sindhu (no PIN) → autocomplete fodder
 *
 * Players container stays empty by design — the test scenario starts
 * "no one signed up yet."
 *
 * Set `SEED_DEV_SCENARIO=played-thursday` for the same fixtures but a session
 * that JUST happened (3h ago, signup closed) plus a 4-player roster and 3 kudos
 * received by Lin — so the post-session surfaces (game logger, give-kudos +
 * received-kudos cards, drills, calibration) all render. Sign in as Lin (2468)
 * → Stats. See `scripts/dev-demo.sh`.
 *
 * Set `SEED_DEV_SCENARIO=metrics-history` for `fresh-thursday` plus twelve
 * PAST weekly sessions with rosters, waitlists, cancels, sign-up times and
 * payments, so Admin → Metrics has something to draw
 * (docs/plans/usage-metrics.md). The extra names are famous players too.
 *
 * Set `SEED_DEV_SCENARIO=six-feathers` for `fresh-thursday` plus a SECOND
 * club run the way a WhatsApp club runs (docs/plans/six-feathers-onboarding.md):
 * a full 4-court Saturday list of 32, a waiting list of drop-ins, and a 72-hour
 * late-cancel window. Sign in as Chong Wei (PIN 1357) for the organiser, or
 * Taufik (PIN 2468) for a member. Needs the multi-group flag on
 * (`npm run dev:next:mock`).
 *
 * Plays well with SEED_DEV_ADMIN — they seed different docs and both can
 * be active simultaneously. Refuses when real Cosmos is configured.
 */
function seedDevScenarioIfRequested(containerName: string) {
  if (g._devScenarioSeeded) return;
  if (process.env.COSMOS_CONNECTION_STRING) return;
  const scenario = process.env.SEED_DEV_SCENARIO;
  if (
    scenario !== 'fresh-thursday' &&
    scenario !== 'played-thursday' &&
    scenario !== 'metrics-history' &&
    scenario !== 'six-feathers'
  ) return;
  // `played-thursday` is a session that JUST happened (3h ago) so the
  // post-session windows are open — the game logger, the give-kudos card, and
  // calibration all have live data. `fresh-thursday` is the upcoming (+48h)
  // signup-open session. Both seed the same members + catalog + Lin check-ins.
  const played = scenario === 'played-thursday';
  // Only seed once, on first access to any container we care about.
  // `memberships` and `groups` too: with groups on, a name-and-PIN sign-in
  // reads the roster before it reads any member, and a seed that waited for
  // `members` answered that first sign-in "no such person". `identities` for
  // the same reason: "Forgot your PIN?" looks the email up before anything
  // else, and on a fresh server that lookup found no Lin and sent no code.
  if (!['sessions', 'members', 'memberships', 'groups', 'identities'].includes(containerName)) return;

  const now = new Date();
  const sessionDate = new Date(now.getTime() + (played ? -3 * 60 * 60 * 1000 : 2 * 24 * 60 * 60 * 1000));
  const deadlineDate = new Date(now.getTime() + (played ? -27 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000));
  const datetime = sessionDate.toISOString();
  const deadline = deadlineDate.toISOString();
  const sessionId = sessionIdFromDate(datetime, BPM_GROUP_ID);

  // Sessions container: session doc + pointer doc. Both stamped `groupId`
  // the way the Phase 2 backfill stamps production, so dev never relies on
  // the transition tolerance for unstamped rows.
  mockStore.sessions ??= [];
  if (!mockStore.sessions.find((s) => s.id === sessionId)) {
    mockStore.sessions.push({
      id: sessionId,
      sessionId,
      groupId: BPM_GROUP_ID,
      title: 'Thursday Badminton',
      datetime,
      endDatetime: new Date(sessionDate.getTime() + 2 * 60 * 60 * 1000).toISOString(),
      deadline,
      courts: 2,
      costPerCourt: 60,
      maxPlayers: 12,
      signupOpen: !played,
      locationVenue: "Wing's Badminton",
      locationAddress: '11820 Horseshoe Way, Richmond',
      showCostBreakdown: true,
      createdAt: now.toISOString(),
    });
  }
  if (!mockStore.sessions.find((s) => s.id === POINTER_ID)) {
    mockStore.sessions.push({
      id: POINTER_ID,
      sessionId: POINTER_ID,
      groupId: BPM_GROUP_ID,
      activeSessionId: sessionId,
      updatedAt: now.toISOString(),
    });
  }

  // Members container: invite list with mixed PIN states.
  //
  // Famous badminton player first names — recognizable as fixtures by anyone
  // who plays the sport, and deliberately non-overlapping with any real
  // friend-group roster. Covers single-name (Lin), conventional first names
  // (Viktor, Carolina, Akane, Kento), and last-name-as-first (Sindhu).
  mockStore.members ??= [];
  const linSalt = randomBytes(16);
  const linHash = scryptSync('2468', linSalt, 32, { N: 16384, r: 8, p: 1 });
  const seedMembers = [
    {
      name: 'Lin',  // Lin Dan, CHN. PIN 2468 → sign-in flow.
      pinHash: `${linSalt.toString('hex')}:${linHash.toString('hex')}`,
    },
    { name: 'Viktor' },    // Viktor Axelsen, DEN. No PIN → create-account flow.
    { name: 'Carolina' },  // Carolina Marin, ESP.
    { name: 'Akane' },     // Akane Yamaguchi, JPN.
    { name: 'Kento' },     // Kento Momota, JPN.
    { name: 'Sindhu' },    // P. V. Sindhu, IND.
  ];
  for (const m of seedMembers) {
    if (mockStore.members.find((existing) => (existing as { name?: string }).name === m.name)) {
      continue;
    }
    mockStore.members.push({
      id: `dev-member-${m.name.toLowerCase()}`,
      name: m.name,
      role: 'member',
      active: true,
      sessionCount: 0,
      createdAt: now.toISOString(),
      ...(m.pinHash ? { pinHash: m.pinHash } : {}),
    });
  }
  // Lin also has an email on file, so "Forgot your PIN?" can be tried
  // locally: the reset needs an account with BOTH a PIN and an email, and no
  // other seed has one. The identity is the email's reservation
  // (`lib/authIdentity.ts`); the code itself prints in the terminal.
  mockStore.identities ??= [];
  if (!mockStore.identities.find((i) => (i as { id?: string }).id === 'email:lin@example.com')) {
    mockStore.identities.push({
      id: 'email:lin@example.com',
      provider: 'email',
      memberId: 'dev-member-lin',
      createdAt: now.toISOString(),
    });
  }

  // Every seeded person joins the dev group, so the roster, the name
  // reservations and every group-scoped read look backfilled rather than
  // half-migrated.
  for (const m of seedMembers) {
    seedDevGroupMembership({ id: `dev-member-${m.name.toLowerCase()}`, name: m.name }, now.toISOString());
  }

  // Value-Hub Slice-0: seed the racket catalog so the recommendation card +
  // gear picker have data, and one sample game so /api/games isn't empty during
  // e2e. Seeded here (not on equipmentCatalog/gameResults first-access) because
  // this whole block runs once, gated on sessions/members access.
  mockStore.equipmentCatalog ??= [];
  for (const item of equipmentCatalogSeed.items) {
    if (!mockStore.equipmentCatalog.find((c) => c.id === (item as { id: string }).id)) {
      mockStore.equipmentCatalog.push(item as Record<string, unknown>);
    }
  }
  mockStore.gameResults ??= [];
  if (mockStore.gameResults.length === 0) {
    mockStore.gameResults.push({
      id: randomBytes(16).toString('hex'),
      sessionId,
      teamA: ['Lin', 'Viktor'],
      teamB: ['Carolina', 'Akane'],
      scoreA: 21,
      scoreB: 17,
      loggedBy: 'Lin',
      loggedAt: now.toISOString(),
    });
  }

  // Skill self-assessment: two snapshots for Lin ~5 weeks apart so the trend
  // hero has a then-vs-now overlay to render (Switch → Commitment).
  mockStore.assessments ??= [];
  if (mockStore.assessments.length === 0) {
    // `who` is parameterised because this used to hardcode Lin — seeding a
    // cohort through it silently filed every other member's check-in under
    // Lin, so the comparison saw a cohort of zero and hid itself.
    const mkSnapshot = (
      id: string,
      daysAgo: number,
      ratingMap: Record<string, number>,
      who: { memberId: string; name: string } = { memberId: 'dev-member-lin', name: 'Lin' },
    ) => {
      const ratings = Object.entries(ratingMap).map(([skillKey, value]) => ({
        skillKey,
        value,
        source: 'self' as const,
      }));
      const score = scoreAssessment(ratings);
      return {
        id,
        memberId: who.memberId,
        name: who.name,
        takenAt: new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString(),
        ratings,
        overall: score.overall,
        dimensionScores: score.dimensionScores,
        phase: placePhase(score.overall),
      };
    };
    mockStore.assessments.push(
      mkSnapshot('dev-assess-lin-1', 35, {
        serves_returns: 3, net_play: 2, clears_lifts: 3, drops: 2, drives: 2, smashes: 3, grip_deception: 2,
        footwork_split_step: 3, court_coverage: 2, speed_stamina: 3,
        game_reading: 3, consistency: 2, rules_strategy: 3, training_mindset: 4,
      }),
      mkSnapshot('dev-assess-lin-2', 5, {
        serves_returns: 4, net_play: 3, clears_lifts: 3, drops: 3, drives: 3, smashes: 4, grip_deception: 3,
        footwork_split_step: 4, court_coverage: 3, speed_stamina: 3,
        game_reading: 3, consistency: 4, rules_strategy: 4, training_mindset: 4,
      }),
    );

    // A rated COHORT, so the club-comparison surfaces are reachable offline.
    // Without this the bands endpoint correctly returns nothing and "Where you
    // sit" correctly does not render — which looks identical to a bug.
    //
    // Exactly five others, because that IS the minimum (lib/clubBands.ts
    // MIN_COHORT), enforced per skill. Four would silently hide everything, so
    // this doubles as a live check that the guard is set where we think.
    //
    // Ratings vary BY DIMENSION rather than being flat, so the three median
    // ticks land in different places and the bars are worth looking at.
    const cohort: [string, number][] = [
      ['viktor', 5],
      ['carolina', 4],
      ['akane', 3],
      ['kento', 2],
      ['sindhu', 2],
    ];
    const clamp15 = (n: number) => Math.max(1, Math.min(5, n));
    for (const [who, base] of cohort) {
      const byDimension: Record<string, number> = {};
      for (const s of SKILLS) {
        const offset = s.dimension === 'physical' ? -1 : s.dimension === 'mental' ? 1 : 0;
        byDimension[s.key] = clamp15(base + offset);
      }
      mockStore.assessments.push(
        mkSnapshot(`dev-assess-${who}`, 6, byDimension, {
          memberId: `dev-member-${who}`,
          name: who.charAt(0).toUpperCase() + who.slice(1),
        }),
      );
    }
  }

  // Kit for the club tally. Four members on the same string so the entry
  // clears CLUB_GEAR_MIN_COHORT (3) and "What the club plays" has something to
  // say; Sindhu is on a different one so the list is a ranking rather than a
  // single row. Below the threshold the endpoint drops entries entirely, which
  // again looks exactly like a broken read if there is no data at all.
  mockStore.playerGear ??= [];
  if (mockStore.playerGear.length === 0) {
    // Two members keep a spare string in the bag, which is both realistic and
    // what makes the tally a RANKING (BG65 4, Aerobite 3) rather than a single
    // row. It also exercises the one-vote-per-member-per-label rule.
    const kit: [string, string, string[]][] = [
      ['lin', 'Astrox 88D Pro', ['Yonex BG65']],
      ['viktor', 'Astrox 100ZZ', ['Yonex BG65', 'Yonex Aerobite']],
      ['carolina', 'Arcsaber 11 Pro', ['Yonex BG65']],
      ['akane', 'Nanoflare 800', ['Yonex BG65', 'Yonex Aerobite']],
      ['kento', 'Astrox 88S Pro', ['Yonex Aerobite']],
      ['sindhu', 'Nanoflare 700', ['Yonex Nanogy 95']],
    ];
    for (const [who, racket, strings] of kit) {
      mockStore.playerGear.push({
        // Seeded documents must carry a concurrency token like any other.
        // `playerGear` is the only container written under `IfMatch`, and
        // without an etag its route cannot pick the upsert branch at all — it
        // fell through to `create`, hit the id that was already here, and
        // answered `save_conflict` on every retry. Net effect: not one fixture
        // member could add a racket or a string in local dev.
        _etag: `mock-etag-seed-${who}`,
        id: `gear-dev-member-${who}`,
        memberId: `dev-member-${who}`,
        items: [
          { id: `${who}-racket`, catalogId: null, category: 'racket', label: racket },
          ...strings.map((label, i) => ({
            id: `${who}-string-${i}`,
            catalogId: null,
            category: 'string',
            label,
          })),
        ],
        activeRacketId: `${who}-racket`,
        playFormat: 'doubles',
        updatedAt: now.toISOString(),
      });
    }
  }

  // played-thursday extras: a roster (so the post-session logger sees Lin as
  // "attended") and a few kudos received by Lin (so the "Kudos you've received"
  // card renders). The give-kudos card derives its co-players from the seeded
  // game above, which now sits in the just-passed active session.
  if (played) {
    mockStore.players ??= [];
    for (const name of ['Lin', 'Viktor', 'Carolina', 'Akane']) {
      const dup = mockStore.players.find(
        (p) => (p as { sessionId?: string }).sessionId === sessionId && (p as { name?: string }).name === name,
      );
      if (!dup) {
        mockStore.players.push({
          id: `dev-player-${name.toLowerCase()}`,
          sessionId,
          name,
          removed: false,
          signedUpAt: now.toISOString(),
        });
      }
    }
    mockStore.kudos ??= [];
    if (mockStore.kudos.length === 0) {
      const mkKudos = (raterName: string, tag: string) => ({
        id: randomBytes(16).toString('hex'),
        recipientMemberId: 'dev-member-lin',
        recipientName: 'Lin',
        raterMemberId: `dev-member-${raterName.toLowerCase()}`,
        raterName,
        sessionId,
        tag,
        createdAt: now.toISOString(),
      });
      mockStore.kudos.push(mkKudos('Viktor', 'clutch'), mkKudos('Carolina', 'great_defense'), mkKudos('Akane', 'clutch'));
    }
  }

  if (scenario === 'metrics-history') seedDevMetricsHistory(now);
  if (scenario === 'six-feathers') seedDevSixFeathers(now);

  // One card payment Stripe sent that the webhook could not apply
  // (lib/cardPay.ts `fileCardReview`): the Checkout charged more than the lines
  // it was for. It sits under "Needs a look" so the inbox's card row can be
  // seen on the mock store — e-transfers are deliberately NOT set up here, so
  // this is also the "card rows with no Gmail script" state.
  mockStore.payments ??= [];
  if (!mockStore.payments.find((p) => p.id === 'card:cs_dev_mismatch')) {
    mockStore.payments.push({
      id: 'card:cs_dev_mismatch',
      groupId: BPM_GROUP_ID,
      source: 'card',
      card: { checkoutId: 'cs_dev_mismatch', kind: 'payment' },
      senderName: 'Lin',
      amountCents: 4500,
      memo: null,
      subject: 'Stripe Checkout cs_dev_mismatch',
      receivedAt: new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
      authenticated: true,
      status: 'review',
      reason: 'card_amount_mismatch',
      memberId: 'dev-member-lin',
      payerName: 'Lin',
      allocations: [],
      suggestions: [{ memberId: 'dev-member-lin', name: 'Lin', owedCents: 0, proposed: [] }],
      createdAt: now.toISOString(),
    });
  }

  g._devScenarioSeeded = true;
  console.warn(
    `[dev] SEED_DEV_SCENARIO=${scenario}: seeded session ${sessionId} ` +
      `(${played ? 'just played (3h ago), signup closed' : 'signupOpen'}, deadline ${deadline.slice(0, 10)}) ` +
      `+ 6 famous-player invite-list members (Lin has PIN 2468 and email lin@example.com, others have no PIN) ` +
      `+ ${equipmentCatalogSeed.items.length}-racket catalog + 1 sample game + 2 skill-assessment snapshots for Lin` +
      `${played ? ' + 4-player roster + 3 kudos received by Lin' : ''}. Mock store only.`,
  );
}

/**
 * Twelve past Thursdays for Admin → Metrics. Deterministic (no randomness
 * beyond ids): attendance swings between 9 and 14 against 12 spots, so some
 * weeks waitlist; one self-cancel every third week; sign-ups land minutes to
 * hours after opening; everything but the latest week is settled and mostly
 * paid. Legacy-shaped rows (no memberId) for the non-member names, as older
 * production rows are.
 */
function seedDevMetricsHistory(now: Date) {
  const regulars = ['Lin', 'Viktor', 'Carolina', 'Akane', 'Kento', 'Sindhu'];
  const visitors = ['Chen Long', 'Tai Tzu Ying', 'Lee Chong Wei', 'Ratchanok', 'Ginting', 'Chou Tien Chen', 'Marescia', 'An Se Young'];
  const DAY = 24 * 60 * 60 * 1000;
  mockStore.sessions ??= [];
  mockStore.players ??= [];
  for (let w = 1; w <= 12; w++) {
    const at = new Date(now.getTime() - 7 * w * DAY);
    const datetime = at.toISOString();
    const sessionId = sessionIdFromDate(datetime, BPM_GROUP_ID);
    if (mockStore.sessions.find((s) => s.id === sessionId)) continue;
    const opened = new Date(at.getTime() - 5 * DAY);
    const settledAt = w >= 2 ? new Date(at.getTime() + DAY).toISOString() : undefined;
    mockStore.sessions.push({
      id: sessionId,
      sessionId,
      groupId: BPM_GROUP_ID,
      title: 'Thursday Badminton',
      datetime,
      // Two hours on court and the night's tubes, so BPM Replay has hours and
      // the club's shuttles to draw (docs/plans/season-wrapped.md).
      endDatetime: new Date(at.getTime() + 2 * 60 * 60 * 1000).toISOString(),
      birdUsages: [{ purchaseId: 'dev-history-shuttles', purchaseName: 'Victor Master No.3', tubes: 2 + (w % 2), costPerTube: 30, totalBirdCost: 30 * (2 + (w % 2)) }],
      deadline: new Date(at.getTime() - DAY).toISOString(),
      courts: 2,
      costPerCourt: 60,
      maxPlayers: 12,
      signupOpen: false,
      signupOpenedAt: opened.toISOString(),
      ...(settledAt ? { settled: { at: settledAt, costPerPerson: 10, totalCost: 120, courtTotal: 120, birdTotal: 0, playerCount: 12, playerNames: [] } } : {}),
    });
    // Visitors arrive over the months: the older the week, the fewer of them.
    const visitorsThisWeek = visitors.slice(0, Math.max(3, 8 - Math.floor(w / 2)) - (w % 3));
    const names = [...regulars, ...visitorsThisWeek];
    names.forEach((name, i) => {
      const member = regulars.includes(name);
      const confirmedSlot = i < 12;
      const minutes = 3 + i * i * (2 + (w % 4));
      const paid = settledAt !== undefined && (i + w) % 7 !== 0;
      mockStore.players!.push({
        id: `dev-history-${w}-${i}-${randomBytes(3).toString('hex')}`,
        sessionId,
        groupId: BPM_GROUP_ID,
        name,
        ...(member ? { memberId: `dev-member-${name.toLowerCase()}` } : {}),
        timestamp: new Date(opened.getTime() + minutes * 60 * 1000).toISOString(),
        waitlisted: !confirmedSlot,
        removed: w % 3 === 0 && i === 4,
        ...(w % 3 === 0 && i === 4 ? { cancelledBySelf: true } : {}),
        paid: paid && confirmedSlot,
        // What settle writes on every billed row, paid or not: the frozen
        // share and when it froze (Profile → Account balance reads both).
        ...(settledAt && confirmedSlot ? { owedAmount: 10, settledAt } : {}),
        ...(paid && confirmedSlot && i % 2 === 0 && settledAt
          ? { paidAt: new Date(Date.parse(settledAt) + (i % 5) * DAY).toISOString(), paidVia: 'manual' }
          : {}),
      });
    });
  }
  // Two regulars who said yes to being named beside a club-mate, so BPM
  // Replay's "Your regulars" has names to show; the rest never answered.
  for (const name of ['Viktor', 'Carolina']) {
    const m = mockStore.members?.find((x) => x.id === `dev-member-${name.toLowerCase()}`);
    if (m && !m.statsPrivacy) m.statsPrivacy = { clubComparison: true, promptedAt: now.toISOString() };
  }
  // Two of Lin's rackets: one strung and paid for five weeks ago, one ready
  // and owed now, so Account balance has a stringing line and a second series.
  mockStore.stringingJobs ??= [];
  const racket = (id: string, jobNo: string, status: string, at: number, paid: boolean) => ({
    id, groupId: BPM_GROUP_ID, memberId: 'dev-member-lin', jobNo, memberName: 'Lin',
    stringerId: null, stringerName: null, status, racketLabel: 'Yonex Astrox 88D Pro', stringLabel: 'Yonex BG80',
    tensionMains: 25, tensionCrosses: 26, method: '', priceCents: 3200, readyBy: null,
    acceptedAt: new Date(now.getTime() - at - DAY).toISOString(),
    paidAt: paid ? new Date(now.getTime() - at).toISOString() : null,
    createdAt: new Date(now.getTime() - at - 3 * DAY).toISOString(),
    updatedAt: new Date(now.getTime() - at).toISOString(),
  });
  if (!mockStore.stringingJobs.some((j) => j.id === 'dev-job-paid')) {
    mockStore.stringingJobs.push(racket('dev-job-paid', 'J-0901', 'picked_up', 35 * DAY, true));
    mockStore.stringingJobs.push(racket('dev-job-ready', 'J-0902', 'ready', 2 * DAY, false));
  }
  // Usage records (docs/plans/usage-metrics.md) for the last 20 days, so the
  // Metrics page's App usage card has something to draw. Regulars open the
  // app most days; visits fan out across the tabs.
  mockStore.events ??= [];
  const tabs = ['home', 'home', 'home', 'skills', 'profile', 'stringing'];
  for (let d = 0; d < 20; d++) {
    regulars.forEach((name, r) => {
      if ((d + r) % 3 === 2) return;
      const memberId = `dev-member-${name.toLowerCase()}`;
      const at = (h: number) => new Date(now.getTime() - d * DAY - h * 3_600_000).toISOString();
      const base = { groupId: BPM_GROUP_ID, memberId, name };
      mockStore.events!.push({ ...base, id: randomBytes(8).toString('hex'), kind: 'app_open', at: at(r + 1), platform: r % 2 ? 'ios' : 'installed' });
      mockStore.events!.push({ ...base, id: randomBytes(8).toString('hex'), kind: 'tab_view', at: at(r + 1), tab: tabs[(d + r) % tabs.length] });
      if (d % 7 === r) mockStore.events!.push({ ...base, id: randomBytes(8).toString('hex'), kind: 'sign_in', at: at(r + 1), via: r % 3 ? 'pin' : 'google' });
    });
  }
}

/**
 * The second club for `SEED_DEV_SCENARIO=six-feathers`. Its ids carry the
 * `${groupId}:` prefix a real new group gets (`groupDocId`), so the two clubs
 * sit side by side the way they would in production. Names are famous players,
 * like every fixture here, and none of them is a name from the real club's
 * chat — "is this the seed or real data?" must never be a question.
 */
const DEV_SIX_FEATHERS_GROUP_ID = 'dev-six-feathers';

function seedDevSixFeathers(now: Date) {
  const groupId = DEV_SIX_FEATHERS_GROUP_ID;
  if (mockStore.groups?.find((r) => r.id === groupId)) return;
  const DAY = 24 * 60 * 60 * 1000;
  const createdAt = new Date(now.getTime() - 21 * DAY).toISOString();
  const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const memberIdOf = (name: string) => `dev-sf-${slug(name)}`;

  // 32 on this week's list (4 courts × 8), four regulars out this week, and
  // three drop-ins waiting — the shape of the club's own chat.
  const confirmed = [
    'Chong Wei', 'Taufik', 'Hendra', 'Ahsan', 'Gideon', 'Tzu Ying', 'Ratchanok', 'Saina',
    'Srikanth', 'Prannoy', 'Lakshya', 'Satwik', 'Chirag', 'Ginting', 'Jonatan', 'Yuqi',
    'Chen Long', 'Haifeng', 'Yunlei', 'Zhang Nan', 'Yaqiong', 'Greysia', 'Apriyani', 'Nozomi',
    'Misaki', 'Ayaka', 'Kirsty', 'Beiwen', 'Kean Yew', 'Antonsen', 'Mathias', 'Se Young',
  ];
  const outThisWeek = ['Seung Jae', 'Yuta', 'Arisa', 'Hoki'];
  const waiting = ['Kodai', 'Popov', 'Hongyang'];
  const pins: Record<string, string> = { 'Chong Wei': '1357', Taufik: '2468' };

  mockStore.groups ??= [];
  mockStore.groups.push({
    id: groupId,
    name: 'Six Feathers (demo)',
    sport: 'badminton',
    ownerMemberId: memberIdOf('Chong Wei'),
    createdAt,
    createdBy: memberIdOf('Chong Wei'),
    settings: {
      skipDates: [],
      maxPlayers: 32,
      lateCancelHours: 72,
      run: { style: 'members_first', playersPerCourt: 8, money: 'off' },
    },
  });

  mockStore.members ??= [];
  mockStore.memberships ??= [];
  for (const name of [...confirmed, ...outThisWeek, ...waiting]) {
    const id = memberIdOf(name);
    const pin = pins[name];
    let pinHash: string | undefined;
    if (pin) {
      const salt = randomBytes(16);
      pinHash = `${salt.toString('hex')}:${scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex')}`;
    }
    mockStore.members.push({
      id,
      name,
      role: 'member',
      active: true,
      sessionCount: 0,
      createdAt,
      ...(pinHash ? { pinHash } : {}),
    });
    const nameLower = name.trim().toLowerCase();
    const owner = name === 'Chong Wei';
    mockStore.memberships.push({
      id: `${groupId}:${id}`,
      groupId,
      memberId: id,
      name,
      nameLower,
      role: owner ? 'owner' : 'member',
      status: 'active',
      joinedAt: createdAt,
      joinedVia: owner ? 'create' : 'admin',
      // Members and drop-ins, as the roster import marks them: the three
      // waiting are drop-ins, everyone else a member (members-first window).
      regular: !waiting.includes(name),
    });
    mockStore.memberships.push({ id: `${groupId}:name:${nameLower}`, groupId, kind: 'name', memberId: id, nameLower });
  }

  // The next Saturday at least two days out, 7 PM in the club's zone: a
  // demo that says "Sat 12:25 AM" (now + 2 days) reads as a broken app. Two
  // days out keeps it inside the 72-hour late-cancel window, so a member's
  // cancel shows the warning. The offset is read for that date, so a DST
  // change in between is honoured.
  const zone = 'America/Vancouver';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
  const todayNoon = Date.parse(`${today}T12:00:00Z`);
  let ahead = (6 - new Date(todayNoon).getUTCDay() + 7) % 7;
  if (ahead < 2) ahead += 7;
  const day = new Date(todayNoon + ahead * DAY);
  const offset = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(day)
    .find((part) => part.type === 'timeZoneName')
    ?.value.replace('GMT', '') || '-08:00';
  const datetime = `${day.toISOString().slice(0, 10)}T19:00:00${offset}`;
  const sessionDate = new Date(datetime);
  const sessionId = sessionIdFromDate(datetime, groupId);
  const opened = new Date(now.getTime() - 3 * DAY);
  mockStore.sessions ??= [];
  mockStore.sessions.push({
    id: sessionId,
    sessionId,
    groupId,
    title: 'Saturday Badminton',
    datetime,
    endDatetime: new Date(sessionDate.getTime() + 3 * 60 * 60 * 1000).toISOString(),
    deadline: new Date(sessionDate.getTime() - 2 * 60 * 60 * 1000).toISOString(),
    courts: 4,
    costPerCourt: 0,
    maxPlayers: 32,
    signupOpen: true,
    signupOpenedAt: opened.toISOString(),
    locationName: 'Courts 1–4',
    createdAt: opened.toISOString(),
    // What advance would copy from the club's "Members first" style
    // (docs/plans/members-first-window.md). Two days out, the window has
    // usually ended; advance a later Saturday to see it open.
    membersFirst: { daysBefore: 5, time: '23:59' },
  });
  const pointerId = groupDocId(groupId, POINTER_ID);
  mockStore.sessions.push({
    id: pointerId,
    sessionId: pointerId,
    groupId,
    activeSessionId: sessionId,
    updatedAt: now.toISOString(),
  });

  mockStore.players ??= [];
  [...confirmed, ...waiting].forEach((name, i) => {
    mockStore.players!.push({
      id: `dev-sf-player-${slug(name)}`,
      sessionId,
      groupId,
      name,
      memberId: memberIdOf(name),
      timestamp: new Date(opened.getTime() + (i + 1) * 7 * 60 * 1000).toISOString(),
      waitlisted: i >= confirmed.length,
      ...(i >= confirmed.length ? { waitingForMembers: true } : {}),
      removed: false,
    });
  });
  // A member's guest, the way the club writes one: `Busanan (Hendra)`
  // (docs/plans/six-feathers-guests.md). "Members first" lets members bring
  // two; the session is full, so the guest waits behind the drop-ins.
  mockStore.players!.push({
    id: 'dev-sf-guest-busanan',
    sessionId,
    groupId,
    name: 'Busanan (Hendra)',
    guestName: 'Busanan',
    guestOf: memberIdOf('Hendra'),
    timestamp: new Date(opened.getTime() + (confirmed.length + waiting.length + 1) * 7 * 60 * 1000).toISOString(),
    waitlisted: true,
    waitingForMembers: true,
    removed: false,
  });
}

/** Monotonic across the whole mock store — an etag only has to be unique. */
let etagSeq = 0;

function getMockContainer(name: string) {
  if (!mockStore[name]) mockStore[name] = [];
  seedDevAdminIfRequested(name);
  seedDevScenarioIfRequested(name);
  const store = mockStore[name];

  return {
    items: {
      query(q: { query: string; parameters?: { name: string; value: unknown }[] }) {
        return {
          fetchAll: async () => {
            const params: Record<string, unknown> = {};
            for (const p of q.parameters ?? []) {
              params[p.name] = p.value;
            }
            let results = [...store];
            if ('@sessionId' in params) {
              results = results.filter((r) => r.sessionId === params['@sessionId']);
            }
            if (q.query.includes('c.removed != true')) {
              results = results.filter((r) => r.removed !== true);
            }
            if (q.query.includes('c.waitlisted != true')) {
              results = results.filter((r) => r.waitlisted !== true);
            }
            // Mirrors resolveMemberId (app/api/equipment/gear/route.ts) and
            // resolveSubject (app/api/recommend/route.ts), both of which
            // filter members by `AND c.active = true` so a stale inactive
            // same-name row can't shadow the real one. Without this the mock
            // silently ignored the clause and both resolvers converged on
            // "first match" regardless of active — masking exactly the
            // divergence those two queries exist to prevent.
            if (q.query.includes('c.active = true')) {
              results = results.filter((r) => r.active === true);
            }
            if ('@name' in params) {
              results = results.filter(
                (r) => typeof r.name === 'string' &&
                  r.name.toLowerCase() === String(params['@name']).toLowerCase()
              );
            }
            // `@id` honours the OPERATOR in the query text, like the
            // `c.removed != true` checks above. `PATCH /api/members` asks
            // `… AND c.id != @id` — "does anyone ELSE hold this name?" — and
            // an equality here answered with the member being renamed and
            // nobody else, so the rename-collision 409 could never fire in a
            // test. A new inequality on another parameter needs the same.
            if ('@id' in params) {
              const excludes = /c\.id\s*(?:!=|<>)\s*@id\b/.test(q.query);
              results = results.filter((r) =>
                excludes ? r.id !== params['@id'] : r.id === params['@id'],
              );
            }
            // `@groupId` — see lib/groupScope.ts. Honoured here so a group
            // isolation test cannot pass vacuously (an unrecognised name means
            // NO filter). Whether an UNSTAMPED row counts as BPM's follows the
            // QUERY TEXT, not a constant: only the tolerant clause from
            // `groupClause()` admits legacy rows, so a plain equality means
            // the same thing here as it does in Cosmos.
            if ('@groupId' in params) {
              const tolerate = queryToleratesUnstamped(q.query);
              results = results.filter((r) =>
                matchesGroup(r, String(params['@groupId']), tolerate),
              );
            } else if (queryToleratesUnstamped(q.query)) {
              // A parameterless `WHERE NOT IS_DEFINED(c.groupId)` — the
              // Phase 2 backfill's own select. Without this the mock returned
              // every row, and a backfill test would happily re-stamp another
              // group's rows to BPM while Cosmos touched only the unstamped
              // ones. (`stringing/jobs` documents the same trap for
              // `NOT IS_DEFINED(c.archivedAt)`.)
              results = results.filter((r) => r.groupId === undefined);
            }
            // Seven routes query `WHERE c.memberId = @memberId`. The mock used
            // to ignore the clause and hand back EVERY row, so several of them
            // grew a JS-side re-filter with a comment explaining the mock does
            // not honor it — while `stats/drills` and `members/[id]/history`
            // relied on the clause alone and were therefore never actually
            // exercised in tests. Honoring it here is what makes those queries
            // mean the same thing in the mock as in Cosmos; the routes that
            // already re-filter are unaffected, since filtering twice is
            // idempotent.
            if ('@memberId' in params) {
              results = results.filter((r) => r.memberId === params['@memberId']);
            }
            // Kudos are queried in BOTH directions — `@recipientMemberId` for
            // what someone received, `@raterMemberId` for what they gave — and
            // account deletion treats those oppositely (received is deleted,
            // given is anonymized so the recipient keeps their count). Without
            // these two the mock returned every kudos row for either query, so
            // the purge deleted both and the test could not tell the two
            // directions apart. Same naming convention as @memberId above.
            if ('@recipientMemberId' in params) {
              results = results.filter(
                (r) => r.recipientMemberId === params['@recipientMemberId'],
              );
            }
            if ('@raterMemberId' in params) {
              results = results.filter((r) => r.raterMemberId === params['@raterMemberId']);
            }
            // The bench's Mine filter (`WHERE c.stringerId = @stringerId`).
            // Same convention as @memberId above: the parameter is named for
            // the field so the mock can honour the clause instead of silently
            // returning every row, which would make the Mine/All split look
            // broken in tests while working in Cosmos.
            // A plus-one's row names its host here, not in `memberId`
            // (docs/plans/plus-one.md); the host's balance reads it by this.
            if ('@guestOf' in params) {
              results = results.filter((r) => r.guestOf === params['@guestOf']);
            }
            if ('@stringerId' in params) {
              results = results.filter((r) => r.stringerId === params['@stringerId']);
            }
            if ('@pointerId' in params) {
              results = results.filter((r) => r.id !== params['@pointerId']);
            }
            if ('@legacyId' in params) {
              results = results.filter((r) => r.id !== params['@legacyId']);
            }
            if ('@activeId' in params) {
              results = results.filter((r) => r.id !== params['@activeId']);
            }
            // `SELECT VALUE COUNT(1)` returns a one-element array holding a
            // NUMBER in Cosmos. The mock used to hand back the rows instead, so
            // a caller counting documents silently read a document where it
            // expected an integer and fell through to its own fallback — which
            // works, but means no test could ever exercise the counting path.
            // It sits AFTER the filters on purpose: it used to short-circuit
            // before them and count the whole container regardless of WHERE,
            // so "how many unstamped rows are left" could never reach zero in
            // a test.
            if (/SELECT\s+VALUE\s+COUNT\(/i.test(q.query)) {
              return { resources: [results.length] as unknown as Record<string, unknown>[] };
            }
            return { resources: results };
          },
        };
      },
      async create(item: Record<string, unknown>) {
        // Cosmos rejects a duplicate id with 409, and the gear route depends on
        // that to make the first-ever write safe against a concurrent one.
        if (item.id !== undefined && store.some((r) => r.id === item.id)) {
          const error = new Error('Conflict') as Error & { code: number };
          error.code = 409;
          throw error;
        }
        const stored = { ...item, _etag: `mock-etag-${++etagSeq}` };
        store.push(stored);
        return { resource: stored };
      },
      async upsert(
        item: Record<string, unknown>,
        options?: { accessCondition?: { type: string; condition: string } },
      ) {
        const idx = store.findIndex((r) => r.id === item.id);
        // Optimistic concurrency, mirroring Cosmos: an `IfMatch` whose etag no
        // longer matches the stored doc is a 412, which is what makes the
        // lost-update retry in app/api/equipment/gear testable at all. Without
        // it the mock silently accepts every write and the interleaving the
        // guard exists to prevent cannot be reproduced.
        const condition = options?.accessCondition;
        if (condition?.type === 'IfMatch') {
          const current = idx >= 0 ? store[idx] : undefined;
          if (!current || current._etag !== condition.condition) {
            const error = new Error('Precondition Failed') as Error & { code: number };
            error.code = 412;
            throw error;
          }
        }
        // Every write mints a new etag, so a reader holding the previous one
        // is stale by definition — same contract as the real service.
        const stored = { ...item, _etag: `mock-etag-${++etagSeq}` };
        if (idx >= 0) store[idx] = stored; else store.push(stored);
        return { resource: stored };
      },
    },
    item(id: string, _pk?: string) {
      return {
        async read() {
          return { resource: store.find((r) => r.id === id) ?? undefined };
        },
        /**
         * Real Cosmos exposes `replace` on an item; the mock did not, so any
         * route doing a read-modify-write could not be exercised here at all —
         * it failed with "replace is not a function" rather than with anything
         * that looked like a data problem. Added with the stringing bench,
         * which is the first route to need it.
         *
         * Replaces in place so array order (and therefore any test asserting
         * on ordering) survives the write, which is also what Cosmos does from
         * a query's point of view once you sort.
         *
         * HONOURS `IfMatch` AND MINTS AN ETAG, like `upsert` above — since
         * 2026-10-06. Until then this ignored the condition and stored the doc
         * with no `_etag` at all, so every read-modify-write under `replace`
         * (`movePointers`, the backfill, the invite list) looked race-safe in
         * tests while the mock could not produce the 412 their retry loops
         * exist for. One-time invites are the first thing whose correctness
         * IS that 412: two sign-ups racing on one link must not both get in.
         */
        async replace(
          next: Record<string, unknown>,
          options?: { accessCondition?: { type: string; condition: string } },
        ) {
          const idx = store.findIndex((r) => r.id === id);
          const condition = options?.accessCondition;
          if (condition?.type === 'IfMatch') {
            const current = idx >= 0 ? store[idx] : undefined;
            if (!current || current._etag !== condition.condition) {
              const error = new Error('Precondition Failed') as Error & { code: number };
              error.code = 412;
              throw error;
            }
          }
          const stored = { ...next, _etag: `mock-etag-${++etagSeq}` };
          if (idx >= 0) store[idx] = stored;
          else store.push(stored);
          return { resource: stored };
        },
        async delete() {
          const idx = store.findIndex((r) => r.id === id);
          if (idx >= 0) store.splice(idx, 1);
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Active session pointer helpers
// ---------------------------------------------------------------------------

export const POINTER_ID = 'active-session-pointer';

/**
 * Derives a session ID from an ISO datetime string, per group. BPM keeps
 * `session-YYYY-MM-DD`; any other group is prefixed (`groupDocId`), because
 * `sessions` has `id === sessionId === partition key` and two groups playing
 * the same date would otherwise 409 on create.
 */
export function sessionIdFromDate(isoDatetime: string, groupId: string): string {
  return groupDocId(groupId, `session-${isoDatetime.slice(0, 10)}`);
}

// ---------------------------------------------------------------------------
// Real Cosmos DB client
// ---------------------------------------------------------------------------
let client: CosmosClient | null = null;

function getClient(): CosmosClient {
  if (!client) {
    const connectionString = process.env.COSMOS_CONNECTION_STRING;
    if (!connectionString) {
      throw new Error('COSMOS_CONNECTION_STRING environment variable is not set');
    }
    client = new CosmosClient(connectionString);
  }
  return client;
}

function getDatabase() {
  const dbName = process.env.COSMOS_DB_NAME || 'badminton';
  return getClient().database(dbName);
}

export function getContainer(name: string): Container {
  if (!process.env.COSMOS_CONNECTION_STRING) {
    return getMockContainer(name) as unknown as Container;
  }
  return getDatabase().container(name);
}

/**
 * Ensures a Cosmos container exists with the given partition key. No-op in
 * mock mode (the mock auto-creates containers). Idempotent — safe to call
 * on every request.
 *
 * MEMOIZED PER PROCESS (2026-09-28). `createIfNotExists` is a metadata
 * round trip to Cosmos (~10–30 ms, in series with the read it guards), and
 * this used to make it on EVERY call: 14 call sites ran it per request, ~8 of
 * them on one Stats mount, while 16 others each hand-rolled a lazy promise to
 * avoid exactly that. The memo lives here so every caller gets it, including
 * the ones that never thought to. A REJECTED attempt is forgotten, so an
 * outage during the first call does not poison the process — the next call
 * tries again, which is the contract the hand-rolled `ready` promises had.
 * Keyed on the partition key too: two callers naming different keys for one
 * container is a bug the registry test catches, not one this memo hides.
 *
 * Use this for containers added after the initial manual portal setup, so
 * a deploy doesn't require a human to provision the container first.
 */
const ensured = new Map<string, Promise<void>>();

export async function ensureContainer(
  name: ContainerName,
  /** Defaults to the registry's key. Passing one is allowed, and the registry test pins it. */
  partitionKeyPath: string = pkOf(name),
): Promise<void> {
  if (!process.env.COSMOS_CONNECTION_STRING) return;
  const key = `${name}|${partitionKeyPath}`;
  let pending = ensured.get(key);
  if (!pending) {
    pending = getDatabase()
      .containers.createIfNotExists({ id: name, partitionKey: { paths: [partitionKeyPath] } })
      .then(() => undefined)
      .catch((err) => {
        ensured.delete(key);
        // The only place a container is created, so the only place a refused
        // create can be named. A shared-throughput database caps at 25
        // containers (docs/azure.md §3); past it this is the line to look for.
        console.error('[ensure-container] createIfNotExists failed', {
          name,
          partitionKeyPath,
          code: (err as { code?: unknown })?.code,
          message: (err as { message?: unknown })?.message,
        });
        throw err;
      });
    ensured.set(key, pending);
  }
  await pending;
}

/** Test seam — forget every provisioned container so cases don't bleed. */
export function _resetEnsuredContainers(): void {
  ensured.clear();
}

/**
 * Resolves a group's active session ID via its pointer document.
 *
 * BPM's pointer is the legacy `active-session-pointer` doc, and BPM alone
 * falls back to `'current-session'` — production data from before the pointer
 * existed. Any other group's pointer lives at `groupDocId(groupId, POINTER_ID)`
 * and has NO fallback: a group with no pointer has no session, and the honest
 * answer is `null`, not an id that points at nothing. Callers decide what that
 * means for them (a 404, an empty list, a skipped best-effort write).
 */
/**
 * The pointer read is the first read of almost every request — a Home mount
 * is five or six of them in parallel, each one a Cosmos round trip for a
 * value that changes once a week. A 5-second memo per group is short enough
 * that a stale answer cannot outlive the admin's own advance screen, and
 * `setActiveSessionId` overwrites it in the same process anyway. Cosmos
 * only: the mock store is reset between tests and a memo there would carry
 * one case's session into the next.
 */
const POINTER_TTL_MS = 5 * 1000;
const pointerMemo = new Map<string, { at: number; id: string | null }>();

function pointerMemoEnabled() {
  return Boolean(process.env.COSMOS_CONNECTION_STRING);
}

/** Test seam: forget every memoized pointer. */
export function _resetPointerMemo() {
  pointerMemo.clear();
}

export async function getActiveSessionId(groupId: string): Promise<string | null> {
  const fallback = groupId === BPM_GROUP_ID ? SESSION_ID : null;
  const hit = pointerMemoEnabled() ? pointerMemo.get(groupId) : undefined;
  if (hit && Date.now() - hit.at < POINTER_TTL_MS) return hit.id;
  try {
    const pointerId = groupDocId(groupId, POINTER_ID);
    const { resource } = await getContainer('sessions').item(pointerId, pointerId).read();
    const id = (resource as { activeSessionId?: string } | undefined)?.activeSessionId ?? fallback;
    if (pointerMemoEnabled()) pointerMemo.set(groupId, { at: Date.now(), id });
    return id;
  } catch (err) {
    // A MISSING pointer is the fallback case (a point read of a doc that does
    // not exist is a 404). Anything else — an outage, a misconfiguration — is
    // a failure, and a failure must not come back as "this group has no
    // session": every caller treats that answer as a true empty. The mock
    // never throws, so this branch is exercised only by production.
    if ((err as { code?: number }).code === 404) {
      if (pointerMemoEnabled()) pointerMemo.set(groupId, { at: Date.now(), id: fallback });
      return fallback;
    }
    throw err;
  }
}

/** Points a group at a new session ID. The pointer's id is its partition key. */
export async function setActiveSessionId(groupId: string, id: string): Promise<void> {
  const pointerId = groupDocId(groupId, POINTER_ID);
  await getContainer('sessions').items.upsert({
    id: pointerId,
    sessionId: pointerId,
    groupId,
    activeSessionId: id,
  });
  // Same process, same answer at once. Another instance learns within the TTL.
  if (pointerMemoEnabled()) pointerMemo.set(groupId, { at: Date.now(), id });
}

// Keep for any remaining references during migration
export const SESSION_ID = 'current-session';

export const DEFAULT_SESSION = {
  id: SESSION_ID,
  title: 'Weekly Badminton Session',
  locationName: '',
  locationAddress: '',
  datetime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  endDatetime: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000).toISOString(),
  deadline: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
  courts: 2,
  maxPlayers: defaultMaxPlayers(),
};
