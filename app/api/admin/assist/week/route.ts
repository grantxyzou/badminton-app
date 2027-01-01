import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthedWithMember, unauthorized } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { resolveGroupId } from '@/lib/groupContext';
import { askAssistant, groundedSentence } from '@/lib/assistant';
import { readWeekFacts } from '@/lib/weekLine';

export const dynamic = 'force-dynamic';

const MAX_LINE = 110;

/**
 * GET /api/admin/assist/week?facts=<json>: the "Needs you" cards in one
 * sentence (docs/plans/organiser-assistant.md). The facts are the numbers the
 * admin's own screen shows, so the line and the cards cannot disagree; they
 * are re-read field by field and carry no name and no typed text. A GET, so
 * asking is not counted as a write that throws away the screen's shared reads.
 * `{ line: null }` = nothing worth saying, or no help to be had.
 */
export async function GET(req: NextRequest) {
  if (!checkRateLimit(`assist:${getClientIp(req)}`, 30, 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  if (!(await isAdminAuthedWithMember(req)).authed) return unauthorized();

  let facts: Record<string, unknown> | null;
  try {
    facts = readWeekFacts(JSON.parse((new URL(req.url).searchParams.get('facts') ?? '').slice(0, 1000)));
  } catch {
    return NextResponse.json({ error: 'bad_facts' }, { status: 400 });
  }
  if (!facts) return NextResponse.json({ line: null });

  const given = facts;
  const line = await askAssistant<string>({
    groupId: resolveGroupId(req),
    job: 'week',
    instructions: `Write one sentence of at most 90 characters that joins the two or three facts that matter most together this week, most urgent first. Example: "Thursday is full and you have 2 tubes left." Cards under it already list each fact alone, so say how they meet, and leave out the rest.`,
    facts: given,
    schema: { type: 'object', properties: { line: { type: 'string' } }, required: ['line'], additionalProperties: false },
    check: (reply) => groundedSentence((reply as { line?: unknown } | null)?.line, given, MAX_LINE),
  });
  return NextResponse.json({ line });
}
