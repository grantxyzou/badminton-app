/**
 * A club's shuttle stock and burn, read once for everyone who needs it.
 *
 * Moved here from `GET /api/birds` so the hourly low-stock alert
 * (`lib/organiserAlerts.ts`) reads the SAME numbers the admin screens show,
 * not a second copy of the arithmetic.
 */
import { groupScope } from './groupScope';
import { normalizeBirdUsages, splitBirdDocs, totalTubes, type BirdDoc } from './birdUsages';
import type { Session } from './types';

export async function readBirdStock(groupId: string, now: number = Date.now()) {
  const scope = groupScope(groupId);
  const resources = await scope.query<BirdDoc>('birds', { orderBy: 'c.date DESC' });

  // The birds container holds two doc kinds, discriminated by `type`:
  // purchases (no `type` or 'purchase') and reconciliation adjustments
  // ('adjustment'). Split them so purchase math never sees adjustment docs.
  // Current stock = total purchased + manual adjustments − total used.
  const { purchases, adjustments, totalPurchased, totalAdjustments } = splitBirdDocs(resources);

  // Pull datetime alongside the usage shapes so we can compute recent-window
  // stats (last 60 days). Burn rate consumers should use those, not
  // totalUsed / recentSessionCount, which mixes time scales.
  const sessions = await scope.query<Pick<Session, 'birdUsage' | 'birdUsages'> & { datetime?: string }>('sessions', {
    select: 'c.birdUsage, c.birdUsages, c.datetime',
    where: 'IS_DEFINED(c.birdUsage) OR IS_DEFINED(c.birdUsages)',
    includeLegacy: true, // stock counts every session's tubes, the legacy doc's included
  });

  // All-time tubes used, both in total and per purchase. The per-purchase
  // map drives `remainingByPurchase`, which the create-session bird picker
  // uses to hide depleted purchases (remaining <= 0).
  // Sum RAW and round once at the end — the same rule reconcile uses, so a
  // stock-take delta can never be a rounding penny off from the stock this
  // GET displays. (Previously totalUsed was pre-rounded before the stock
  // formula while reconcile summed raw.)
  const usedByPurchase = new Map<string, number>();
  let totalUsedRaw = 0;
  for (const s of sessions as Pick<Session, 'birdUsage' | 'birdUsages'>[]) {
    for (const u of normalizeBirdUsages(s)) {
      const t = u.tubes ?? 0;
      totalUsedRaw += t;
      usedByPurchase.set(u.purchaseId, (usedByPurchase.get(u.purchaseId) ?? 0) + t);
    }
  }
  const totalUsed = Math.round(totalUsedRaw * 100) / 100;

  // Clamped at 0 for display — a purchase can be over-consumed (e.g. its
  // tubes were edited down after sessions used them), but negative
  // "remaining" is meaningless to the picker (which hides remaining <= 0).
  const remainingByPurchase: Record<string, number> = {};
  for (const p of purchases as { id: string; tubes: number }[]) {
    remainingByPurchase[p.id] = Math.max(0, Math.round((p.tubes - (usedByPurchase.get(p.id) ?? 0)) * 100) / 100);
  }

  const sixtyDaysAgo = now - 60 * 86_400_000;
  let recentSessionsLast60d = 0;
  let recentUsedLast60d = 0;
  for (const s of sessions as Array<Pick<Session, 'birdUsage' | 'birdUsages'> & { datetime?: string }>) {
    if (typeof s.datetime !== 'string') continue;
    const t = new Date(s.datetime).getTime();
    if (!Number.isFinite(t) || t < sixtyDaysAgo) continue;
    recentSessionsLast60d++;
    recentUsedLast60d += totalTubes(normalizeBirdUsages(s));
  }
  const burnPerSession = recentSessionsLast60d > 0
    ? recentUsedLast60d / recentSessionsLast60d
    : 0;

  // Stock can go negative when recorded usage exceeds recorded purchases
  // (a purchase edited down or deleted after sessions consumed it). Display
  // clamps at 0; the overshoot is surfaced as `stockDrift` so the skew is
  // visible instead of silently rendering "-3 tubes on hand".
  const currentStockRaw = Math.round((totalPurchased + totalAdjustments - totalUsedRaw) * 100) / 100;
  const currentStock = Math.max(0, currentStockRaw);
  const stockDrift = currentStockRaw < 0 ? Math.abs(currentStockRaw) : 0;

  return {
    purchases,
    adjustments,
    remainingByPurchase,
    currentStock,
    /** Tubes recorded as used beyond recorded purchases (0 when records balance). */
    stockDrift,
    totalPurchased,
    totalAdjustments,
    totalUsed,
    // Last-60-day stats — apples-to-apples for burn rate
    recentSessionsLast60d,
    recentUsedLast60d,
    burnPerSession,
  };
}
