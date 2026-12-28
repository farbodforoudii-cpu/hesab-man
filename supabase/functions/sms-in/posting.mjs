// Server-side posting reuses the exact client evidence and matching rules.
import { planSmsIntake, smsTimestamp, smsEvidence, bankSmsClassification } from '../../../js/sms-intake.js';

export function ledgerRecord(rec, settings, txs) {
  const s = rec?.value;
  const bankTime = smsTimestamp(s);
  const start = Date.parse(settings?.startDate);
  const received = Date.parse(rec?.updatedAt);
  // An unconfigured ledger, invalid timestamp or future-dated SMS remains in the inbox.
  if (!bankTime || !Number.isFinite(start) || !Number.isFinite(received) ||
      +bankTime > received + 5 * 60000) return null;
  const plan = planSmsIntake([s], txs, settings.smsDone || {}, settings.startDate);
  // Existing or ambiguous movements are never overwritten or duplicated by ingress.
  if (plan.actions.length !== 1 || plan.actions[0].kind !== 'new') return null;
  const id = 'sms-' + s.id;
  const v = { id, ts: bankTime.toISOString(), amount: s.amount, dir: s.dir,
    desc: s.dir === 'out' ? 'برداشت بلو' : 'واریز بلو',
    type: null, cat: null, ctx: 'personal', cp: '', status: 'pending',
    ...bankSmsClassification(s), src: 'sms', sms: s.id, smsObserved: smsEvidence(s),
    smsAuto: true, created: rec.updatedAt, updated: rec.updatedAt };
  return { id: 'h:tx:' + id, kind: 'tx', key: id, app: 'hesab', updatedAt: rec.updatedAt, value: v };
}

// Called inside one database transaction. A replay is never treated as another payment.
export async function receiveAndPost(rec, ops) {
  if (!await ops.insertInbox(rec)) return false;
  const settings = await ops.settings();
  const txs = await ops.transactions();
  const ledger = ledgerRecord(rec, settings, txs);
  if (ledger) await ops.insertLedger(ledger);
  return true;
}
