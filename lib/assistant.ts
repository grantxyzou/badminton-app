/**
 * THE ORGANISER'S ASSISTANT: the one way an admin job asks a model for help
 * (docs/plans/organiser-assistant.md).
 *
 * The app works out every number and every choice; the model picks among the
 * choices and words the result. So a job hands over FACTS (numbers and fixed
 * words only, never a name or text somebody typed; the one exception is
 * `payer`, which compares names and may answer only with a label), a schema, and a `check`
 * that throws away any reply the facts do not support. Every way this can go
 * wrong (no key, over the allowance, a timeout, a refusal, a reply that fails
 * its check) is the same `null`, and the screen stands without it.
 *
 * One cached answer per club per job (per `subject`, where a job has several
 * open at once), keyed on the facts: reopening Admin asks
 * nothing new, and a refused reply waits an hour before the same facts ask again.
 */
import { createHash } from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import { ASSISTANT_MODEL } from './aiModels';
import { takeClubAiCall } from './aiBudget';
import { groupDocId, groupScope } from './groupScope';
import { ensureClubSettings } from './stringingShop';

export type AssistantJob = 'week' | 'next-session' | 'open-signups' | 'nudge' | 'bill' | 'payer';

const ASSIST_KIND = 'assist';
/** Thinking counts against this too; the answers themselves are one sentence. */
const MAX_OUTPUT_TOKENS = 4000;
const TIMEOUT_MS = 20_000;
const REJECTION_RETRY_MS = 60 * 60 * 1000;

interface AssistDoc {
  id: string;
  kind: typeof ASSIST_KIND;
  key: string;
  /** The checked answer; `null` when the reply was refused. */
  answer: unknown;
  at: string;
}

const RULES = `You help the organiser of a casual badminton club. You are given facts as JSON.
- Use only those facts. Never invent or work out a number: every number you write must appear in them, as digits.
- Never claim that anything not in the facts is fine, done or missing.
- Plain and short, in English unless the task asks for another language. No greeting, emoji, exclamation mark or money.`;

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: TIMEOUT_MS, maxRetries: 1 });

export async function askAssistant<T>(opts: {
  groupId: string;
  job: AssistantJob;
  /** What this answer is about, when two can be open side by side: each keeps its own. */
  subject?: string;
  instructions: string;
  facts: Record<string, unknown>;
  schema: Record<string, unknown>;
  /** The reply as `T`, or `null` when the facts do not support it. */
  check: (reply: unknown) => T | null;
}): Promise<T | null> {
  const { groupId, job, subject, instructions, facts, schema, check } = opts;
  if (!process.env.ANTHROPIC_API_KEY) return null;

  const system = `${RULES}\n\n${instructions}`;
  const content = JSON.stringify(facts);
  const key = createHash('sha256').update(JSON.stringify([ASSISTANT_MODEL, system, schema, content])).digest('hex');
  const id = groupDocId(groupId, `${ASSIST_KIND}-${job}${subject ? `-${subject}` : ''}`);
  const scope = groupScope(groupId);

  try {
    await ensureClubSettings();
    const cached = await scope.read<AssistDoc>('clubSettings', id);
    if (cached?.kind === ASSIST_KIND && cached.key === key) {
      const answer = check(cached.answer);
      if (answer || Date.now() - Date.parse(cached.at) < REJECTION_RETRY_MS) return answer;
    }
  } catch (err) {
    console.warn('[assistant] cache read failed (non-fatal):', err);
  }

  if (!takeClubAiCall(groupId, 'assistant')) {
    console.warn('[club-ai-cap]', { feature: 'assistant', groupId, over: 'club' });
    return null;
  }

  let reply: unknown = null;
  try {
    const message = await client.beta.messages.create({
      model: ASSISTANT_MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      // A declined request is re-run on the model's default stand-in.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      system,
      messages: [{ role: 'user', content }],
    });
    if (message.stop_reason === 'end_turn') {
      reply = JSON.parse(message.content.map((b) => (b.type === 'text' ? b.text : '')).join(''));
    }
  } catch (err) {
    // The service, not these facts: nothing is cached, so the next open asks again.
    console.error(`[assistant] ${job} failed:`, err);
    return null;
  }

  const answer = check(reply);
  if (!answer) console.warn('[assistant] reply refused', { job });
  const doc: AssistDoc = { id, kind: ASSIST_KIND, key, answer: answer ? reply : null, at: new Date().toISOString() };
  await scope.upsert('clubSettings', doc).catch((err) => console.warn('[assistant] cache write failed (non-fatal):', err));
  return answer;
}

const NUMBER_WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const WEEKDAYS = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi;

/**
 * One sentence the facts support, or `null`: short enough, no money, and every
 * number and weekday in it appears in `facts`. It cannot prove a sentence true,
 * only refuse the ones that carry something nobody gave the model.
 */
export function groundedSentence(text: unknown, facts: Record<string, unknown>, maxChars: number): string | null {
  if (typeof text !== 'string') return null;
  const line = text.trim();
  if (!line || line.length > maxChars || /[$\n\r<>]/.test(line)) return null;
  const given = JSON.stringify(facts);
  const known = new Set((given.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  const said = (line.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  for (const word of line.toLowerCase().match(/[a-z]+/g) ?? []) {
    const at = NUMBER_WORDS.indexOf(word);
    if (at >= 0) said.push(at + 2);
  }
  if (said.some((n) => !known.has(n))) return null;
  const lower = given.toLowerCase();
  if ((line.match(WEEKDAYS) ?? []).some((d) => !lower.includes(d.toLowerCase()))) return null;
  return line;
}
