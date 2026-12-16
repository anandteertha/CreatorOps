import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CURRENCIES, INTENTS, PLATFORMS, PROVENANCE_LABELS, type Intent } from '@creatorops/contracts';
import { ApiClientError, api } from '../api';
import { useAppState } from '../app-state';
import { flagLabel, formatMoney, formatWhen, inputToMinor, intentLabel, minorToInput, missingLabel, platformLabel, statusLabel } from '../format';
import type { Deliverable, EmailDetail, Opportunity } from '../types';

type DeliverableDraft = { platform: string; format: string; quantity: string };

type CorrectionForm = {
  intent: Intent;
  brandName: string;
  campaignName: string;
  currency: string;
  min: string;
  max: string;
  raw: string;
  deadline: string;
  timelineRaw: string;
  contactName: string;
  contactEmail: string;
  summary: string;
  deliverables: DeliverableDraft[];
  acknowledgeConflicts: boolean;
};

function toDeliverableDraft(item: Deliverable): DeliverableDraft {
  return {
    platform: item.platform ?? '',
    format: item.format ?? '',
    quantity: item.quantity == null ? '' : String(item.quantity),
  };
}

function formFromOpportunity(opportunity: Opportunity): CorrectionForm {
  return {
    intent: opportunity.intent,
    brandName: opportunity.brandName ?? '',
    campaignName: opportunity.campaignName ?? '',
    currency: opportunity.budget.currency ?? '',
    min: minorToInput(opportunity.budget.minMinor),
    max: minorToInput(opportunity.budget.maxMinor),
    raw: opportunity.budget.raw ?? '',
    deadline: opportunity.timeline.deadline ?? '',
    timelineRaw: opportunity.timeline.raw ?? '',
    contactName: opportunity.contact.name ?? '',
    contactEmail: opportunity.contact.email ?? '',
    summary: opportunity.summary,
    deliverables: opportunity.deliverables.map(toDeliverableDraft),
    acknowledgeConflicts: false,
  };
}

export function DetailWorkspace({ emailId }: { emailId: string }) {
  const { notify, bump } = useAppState();
  const [detail, setDetail] = useState<EmailDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<CorrectionForm | null>(null);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .email(emailId)
      .then((next) => {
        if (cancelled) return;
        setDetail(next);
        setForm(next.opportunity ? formFromOpportunity(next.opportunity) : null);
        setAcknowledged(next.opportunity?.acknowledgedMissingFields ?? []);
        const editable = next.draft && !next.draft.approvedAt ? next.draft : null;
        setDraftSubject(editable?.subject ?? '');
        setDraftBody(editable?.body ?? '');
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof ApiClientError ? caught.message : 'The email could not be loaded.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [emailId]);

  function applyDetail(next: EmailDetail) {
    setDetail(next);
    setForm(next.opportunity ? formFromOpportunity(next.opportunity) : null);
    setAcknowledged(next.opportunity?.acknowledgedMissingFields ?? []);
    const editable = next.draft && !next.draft.approvedAt ? next.draft : null;
    setDraftSubject(editable?.subject ?? '');
    setDraftBody(editable?.body ?? '');
    bump();
  }

  async function run(label: string, action: () => Promise<EmailDetail>, success: string) {
    setBusy(label);
    setError(null);
    try {
      const next = await action();
      applyDetail(next);
      notify(success);
    } catch (caught) {
      const message = caught instanceof ApiClientError ? caught.message : 'The action failed.';
      const refreshed = await api.email(emailId).catch(() => null);
      if (refreshed) applyDetail(refreshed);
      if (!refreshed?.email.lastErrorMessage) setError(message);
    } finally {
      setBusy(null);
    }
  }

  async function saveCorrections() {
    if (!detail?.opportunity || !form) return;
    const opportunity = detail.opportunity;
    const patch: Record<string, unknown> = { expectedVersion: opportunity.version };
    if (form.intent !== opportunity.intent) patch.intent = form.intent;
    if (form.brandName !== (opportunity.brandName ?? '')) patch.brandName = form.brandName.trim() || null;
    if (form.campaignName !== (opportunity.campaignName ?? '')) patch.campaignName = form.campaignName.trim() || null;
    const budgetChanged =
      form.currency !== (opportunity.budget.currency ?? '') ||
      form.min !== minorToInput(opportunity.budget.minMinor) ||
      form.max !== minorToInput(opportunity.budget.maxMinor) ||
      form.raw !== (opportunity.budget.raw ?? '');
    if (budgetChanged) {
      patch.budget = {
        currency: form.currency || null,
        minMinor: inputToMinor(form.min),
        maxMinor: inputToMinor(form.max),
        raw: form.raw.trim() || null,
      };
    }
    if (form.deadline !== (opportunity.timeline.deadline ?? '') || form.timelineRaw !== (opportunity.timeline.raw ?? '')) {
      patch.timeline = {
        startDate: opportunity.timeline.startDate,
        deadline: form.deadline || null,
        raw: form.timelineRaw.trim() || null,
      };
    }
    if (form.contactName !== (opportunity.contact.name ?? '') || form.contactEmail !== (opportunity.contact.email ?? '')) {
      patch.contact = {
        name: form.contactName.trim() || null,
        email: form.contactEmail.trim() || null,
      };
    }
    if (form.summary.trim() && form.summary.trim() !== opportunity.summary) patch.summary = form.summary.trim();
    const nextDeliverables = form.deliverables
      .filter((item) => item.platform || item.format || item.quantity)
      .map((item) => ({
        platform: item.platform || null,
        format: item.format.trim() || null,
        quantity: item.quantity.trim() ? Number(item.quantity) : null,
      }));
    const sameDeliverables = JSON.stringify(nextDeliverables) === JSON.stringify(opportunity.deliverables);
    if (!sameDeliverables) patch.deliverables = nextDeliverables;
    if (form.acknowledgeConflicts) patch.acknowledgeConflicts = true;
    if (Object.keys(patch).length === 1) {
      notify('No changes to save.');
      return;
    }
    await run('save', () => api.correct(emailId, patch), 'Corrections saved. Priority was recalculated.');
  }

  if (loading) return <p>Loading email…</p>;
  if (!detail) return <div className="alert">{error ?? 'Email not found.'}</div>;

  const email = detail.email;
  const opportunity = detail.opportunity;
  const draft = detail.draft && !detail.draft.approvedAt ? detail.draft : null;
  const dirty = Boolean(draft) && (draftSubject !== draft?.subject || draftBody !== draft?.body);
  const canAnalyze = email.status === 'NEW' || email.status === 'FAILED';
  const canReview = email.status === 'NEEDS_REVIEW' && opportunity;
  const blockers = opportunity?.flags.filter((flag) => flag === 'CONFLICTING_TERMS' || flag === 'UNVERIFIED_EVIDENCE') ?? [];
  const missingCovered = (opportunity?.missingFields ?? []).every((field) => acknowledged.includes(field));

  const steps = workflowSteps(email.status);

  return (
    <article aria-busy={busy !== null}>
      <div className="detail-head">
        <Link className="back-link" to="/">
          Back to inbox
        </Link>
        <p className="eyebrow">Status: {statusLabel(email.status)}</p>
        <h1>{email.subject}</h1>
        <p className="muted">
          {email.senderName ? `${email.senderName} · ` : ''}
          {email.senderEmail} · {formatWhen(email.receivedAt)}
        </p>
        <ol className="steps" aria-label="Review steps">
          {steps.map((step) => (
            <li key={step.label} className={step.state}>
              {step.label}
            </li>
          ))}
        </ol>
        <p className="next-step">{nextStep(email.status)}</p>
        <div className="actions">
          {canAnalyze ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void run(
                  'analyze',
                  () => api.analyze(emailId),
                  detail.mode.simulated ? 'Analysis finished with the fixture provider.' : 'Analysis finished.',
                )
              }
            >
              {busy === 'analyze' ? 'Analyzing…' : email.status === 'FAILED' ? 'Retry analysis' : 'Analyze email'}
            </button>
          ) : null}
          {['NEW', 'NEEDS_REVIEW', 'REVIEWED'].includes(email.status) ? (
            <button type="button" className="secondary" disabled={busy !== null} onClick={() => void run('archive', () => api.archive(emailId), 'Email archived.')}>
              Archive
            </button>
          ) : null}
          {email.status === 'APPROVED' ? (
            <button type="button" className="secondary" disabled={busy !== null} onClick={() => void run('reopen', () => api.reopen(emailId), 'Reopened. The approved snapshot was kept.')}>
              Reopen
            </button>
          ) : null}
        </div>
      </div>
      {error ? (
        <div className="alert" role="alert">
          {error}
        </div>
      ) : null}
      {email.lastErrorMessage ? (
        <div className="alert" role="alert" data-testid="analysis-error">
          {email.lastErrorMessage}
        </div>
      ) : null}

      <section className="panel">
        <h2>Original email</h2>
        <pre className="email-body">{email.body}</pre>
      </section>

      <section className="panel">
        <h2>Opportunity</h2>
        {!opportunity ? <p>Not analyzed yet. Run analysis to extract an opportunity. Unknown values stay unknown.</p> : null}
        {opportunity ? (
          <>
            <dl className="facts">
              <dt>Intent</dt>
              <dd>{intentLabel(opportunity.intent)}</dd>
              <dt>Brand</dt>
              <dd>{opportunity.brandName ?? 'Not specified'}</dd>
              <dt>Campaign</dt>
              <dd>{opportunity.campaignName ?? 'Not specified'}</dd>
              <dt>Budget</dt>
              <dd data-testid="budget-value">{formatMoney(opportunity.budget)}</dd>
              <dt>Budget wording</dt>
              <dd>{opportunity.budget.raw ?? 'Not specified'}</dd>
              <dt>Deliverables</dt>
              <dd>
                {opportunity.deliverables.length === 0
                  ? 'Not specified'
                  : opportunity.deliverables
                      .map((item) =>
                        `${item.quantity ?? 'Quantity not specified'} ${item.format ?? 'format not specified'} · ${platformLabel(item.platform)}`,
                      )
                      .join('; ')}
              </dd>
              <dt>Deadline</dt>
              <dd>{opportunity.timeline.deadline ?? 'Not specified'}</dd>
              <dt>Timing wording</dt>
              <dd>{opportunity.timeline.raw ?? 'Not specified'}</dd>
              <dt>Contact</dt>
              <dd>{[opportunity.contact.name, opportunity.contact.email].filter(Boolean).join(' · ') || 'Not specified'}</dd>
              <dt>Summary</dt>
              <dd>{opportunity.summary}</dd>
            </dl>
            <div className="score">
              <div className="score-track" aria-hidden="true">
                <div className={`score-fill ${opportunity.priority.toLowerCase()}`} style={{ width: `${opportunity.priorityScore}%` }} />
              </div>
              <p>
                <strong>Priority {opportunity.priority}</strong> · score {opportunity.priorityScore}
              </p>
            </div>
            <p className="muted">Priority is calculated from rules, separately from the workflow status.</p>
            <ul className="reasons">
              {opportunity.priorityReasons.length === 0 ? <li>No qualifying rules fired.</li> : null}
              {opportunity.priorityReasons.map((reason) => (
                <li key={reason.rule}>
                  {reason.detail} ({reason.points > 0 ? `+${reason.points}` : reason.points})
                </li>
              ))}
            </ul>
            <h3>Flags</h3>
            {opportunity.flags.length === 0 ? <p>No review flags.</p> : null}
            <ul>
              {opportunity.flagDetails.map((flag) => (
                <li key={flag.code}>
                  <strong>{flagLabel(flag.code)}.</strong> {flag.message}
                </li>
              ))}
            </ul>
            <h3>Evidence</h3>
            {opportunity.evidence.length === 0 ? <p>No evidence quotes were kept.</p> : null}
            <ul className="evidence">
              {opportunity.evidence.map((item) => (
                <li key={`${item.field}-${item.quote}`}>
                  {item.field} from {item.source}
                  {provenanceLabel(opportunity.provenance[item.field])}
                  <blockquote>“{item.quote}”</blockquote>
                </li>
              ))}
            </ul>
            {opportunity.adjustments.length > 0 ? (
              <>
                <h3>Adjustments</h3>
                <ul>
                  {opportunity.adjustments.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {detail.extraction ? (
              <p className="muted">
                {detail.mode.simulated ? 'Fixture provider' : 'Live provider'} {detail.extraction.model}. Extraction took{' '}
                {detail.extraction.processingMs} ms. This time is the recorded provider call, not a simulated typing delay.
                {detail.mode.simulated ? ' No network model was called.' : ' The email text was sent to the configured provider.'}
              </p>
            ) : null}
          </>
        ) : null}
      </section>

      {opportunity && form && ['NEEDS_REVIEW', 'REVIEWED', 'DRAFT_READY'].includes(email.status) ? (
        <section className="panel">
          <h2>Corrections</h2>
          <p className="muted">Saved corrections replace the working record and keep the original extraction.</p>
          <div className="form-grid">
            <label className="field">
              Intent
              <select value={form.intent} onChange={(event) => setForm({ ...form, intent: event.target.value as Intent })}>
                {INTENTS.map((intent) => (
                  <option key={intent} value={intent}>
                    {intentLabel(intent)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Brand
              <input value={form.brandName} onChange={(event) => setForm({ ...form, brandName: event.target.value })} />
            </label>
            <label className="field">
              Campaign
              <input value={form.campaignName} onChange={(event) => setForm({ ...form, campaignName: event.target.value })} />
            </label>
            <label className="field">
              Currency
              <select value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value })}>
                <option value="">Not specified</option>
                {CURRENCIES.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Minimum amount
              <input value={form.min} onChange={(event) => setForm({ ...form, min: event.target.value })} inputMode="decimal" />
            </label>
            <label className="field">
              Maximum amount
              <input value={form.max} onChange={(event) => setForm({ ...form, max: event.target.value })} inputMode="decimal" />
            </label>
            <label className="field">
              Budget wording
              <input value={form.raw} onChange={(event) => setForm({ ...form, raw: event.target.value })} />
            </label>
            <label className="field">
              Deadline
              <input type="date" value={form.deadline} onChange={(event) => setForm({ ...form, deadline: event.target.value })} />
            </label>
            <label className="field">
              Timing wording
              <input value={form.timelineRaw} onChange={(event) => setForm({ ...form, timelineRaw: event.target.value })} />
            </label>
            <label className="field">
              Contact name
              <input value={form.contactName} onChange={(event) => setForm({ ...form, contactName: event.target.value })} />
            </label>
            <label className="field">
              Contact email
              <input value={form.contactEmail} onChange={(event) => setForm({ ...form, contactEmail: event.target.value })} />
            </label>
            <label className="field">
              Summary
              <textarea value={form.summary} onChange={(event) => setForm({ ...form, summary: event.target.value })} />
            </label>
            <fieldset>
              <legend>Deliverables</legend>
              {form.deliverables.map((item, index) => (
                <div className="inline" key={index}>
                  <label className="field">
                    Platform
                    <select
                      aria-label={`Deliverable ${index + 1} platform`}
                      value={item.platform}
                      onChange={(event) => {
                        const deliverables = form.deliverables.slice();
                        deliverables[index] = { ...item, platform: event.target.value };
                        setForm({ ...form, deliverables });
                      }}
                    >
                      <option value="">Not specified</option>
                      {PLATFORMS.map((platform) => (
                        <option key={platform} value={platform}>
                          {platformLabel(platform)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Format
                    <input
                      aria-label={`Deliverable ${index + 1} format`}
                      value={item.format}
                      onChange={(event) => {
                        const deliverables = form.deliverables.slice();
                        deliverables[index] = { ...item, format: event.target.value };
                        setForm({ ...form, deliverables });
                      }}
                    />
                  </label>
                  <label className="field">
                    Quantity
                    <input
                      aria-label={`Deliverable ${index + 1} quantity`}
                      value={item.quantity}
                      onChange={(event) => {
                        const deliverables = form.deliverables.slice();
                        deliverables[index] = { ...item, quantity: event.target.value };
                        setForm({ ...form, deliverables });
                      }}
                    />
                  </label>
                </div>
              ))}
              <button
                type="button"
                className="secondary"
                onClick={() => setForm({ ...form, deliverables: [...form.deliverables, { platform: '', format: '', quantity: '' }] })}
              >
                Add deliverable
              </button>
            </fieldset>
            {opportunity.flags.includes('CONFLICTING_TERMS') ? (
              <label className="inline">
                <input
                  type="checkbox"
                  checked={form.acknowledgeConflicts}
                  onChange={(event) => setForm({ ...form, acknowledgeConflicts: event.target.checked })}
                />
                Clear conflicting budget figures without choosing an amount
              </label>
            ) : null}
            <button type="button" disabled={busy !== null} onClick={() => void saveCorrections().catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Corrections could not be saved.'))}>
              {busy === 'save' ? 'Saving…' : 'Save corrections'}
            </button>
          </div>
        </section>
      ) : null}

      {canReview && opportunity ? (
        <section className="panel">
          <h2>Review</h2>
          {blockers.length > 0 ? (
            <p>Correct or clear {blockers.map(flagLabel).join(' and ')} before review can be confirmed.</p>
          ) : (
            <p>Confirm that you reviewed the extraction. Missing information must be acknowledged, not filled in by the model.</p>
          )}
          {opportunity.missingFields.length === 0 ? <p>No missing fields.</p> : null}
          {opportunity.missingFields.map((field) => (
            <label className="inline" key={field}>
              <input
                type="checkbox"
                checked={acknowledged.includes(field)}
                onChange={(event) =>
                  setAcknowledged((current) =>
                    event.target.checked ? [...current, field] : current.filter((item) => item !== field),
                  )
                }
              />
              Acknowledge missing {missingLabel(field)}
            </label>
          ))}
          <button
            type="button"
            disabled={busy !== null || blockers.length > 0 || !missingCovered}
            onClick={() =>
              void run(
                'review',
                () => api.review(emailId, { expectedVersion: opportunity.version, acknowledgedMissingFields: acknowledged }),
                'Review confirmed.',
              )
            }
          >
            Confirm review
          </button>
        </section>
      ) : null}

      {email.status === 'REVIEWED' || email.status === 'DRAFT_READY' || email.status === 'APPROVED' ? (
        <section className="panel">
          <h2>Reply draft</h2>
          <p className="note">No email will be sent.</p>
          {email.status === 'REVIEWED' ? (
            <button type="button" disabled={busy !== null} onClick={() => void run('draft', () => api.draft(emailId), 'Draft created. No email was sent.')}>
              {busy === 'draft' ? 'Drafting…' : 'Generate reply'}
            </button>
          ) : null}
          {draft ? (
            <>
              {draft.stale ? <div className="alert">This draft is stale. Generate a new reply before approval.</div> : null}
              <p className="muted">
                Revision {draft.revision}, saved version {draft.version}. {dirty ? 'Unsaved edits.' : 'No unsaved edits.'}
              </p>
              <label className="field">
                Reply subject
                <input value={draftSubject} onChange={(event) => setDraftSubject(event.target.value)} disabled={draft.stale} />
              </label>
              <label className="field">
                Reply body
                <textarea value={draftBody} onChange={(event) => setDraftBody(event.target.value)} disabled={draft.stale} />
              </label>
              {draftBody.includes('[Your name]') ? <p>Replace [Your name] before approval.</p> : null}
              <div className="actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={!dirty || busy !== null || draft.stale}
                  onClick={() =>
                    void run(
                      'edit',
                      () => api.editDraft(draft.id, { expectedVersion: draft.version, subject: draftSubject, body: draftBody }),
                      'Draft saved.',
                    )
                  }
                >
                  Save draft
                </button>
                <button type="button" disabled={dirty || busy !== null || draft.stale || email.status !== 'DRAFT_READY'} onClick={() => setConfirming(true)}>
                  Approve draft
                </button>
              </div>
            </>
          ) : null}
          {detail.approvedSnapshot ? (
            <>
              <h3>Approved snapshot</h3>
              <p className="muted">
                Approved {detail.approvedSnapshot.approvedAt ? formatWhen(detail.approvedSnapshot.approvedAt) : ''} by{' '}
                {detail.approvedSnapshot.approvedBy ?? 'the reviewer'}. This text is immutable. No email was sent.
              </p>
              <p>
                <strong>{detail.approvedSnapshot.subject}</strong>
              </p>
              <pre className="draft-preview">{detail.approvedSnapshot.body}</pre>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="panel">
        <h2>Recent activity</h2>
        <ul className="activity">
          {detail.activity.map((event) => (
            <li key={event.id}>
              {formatWhen(event.timestamp)} · {event.message}
            </li>
          ))}
        </ul>
      </section>

      {confirming && draft && opportunity ? (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="approve-title">
            <h2 id="approve-title">Approve this saved revision?</h2>
            <p>
              This approves reply version {draft.version} against opportunity version {opportunity.version}. Approval uses the
              saved text, not unsaved edits.
            </p>
            <p className="note">No email will be sent.</p>
            <div className="actions">
              <button
                type="button"
                onClick={() => {
                  setConfirming(false);
                  void run(
                    'approve',
                    () =>
                      api.approve(draft.id, {
                        expectedDraftVersion: draft.version,
                        expectedOpportunityVersion: opportunity.version,
                      }),
                    'Draft approved. No email was sent.',
                  );
                }}
              >
                Approve this revision
              </button>
              <button type="button" className="secondary" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function workflowSteps(status: string): Array<{ label: string; state: 'done' | 'current' | 'upcoming' }> {
  const labels = ['Read', 'Analyze', 'Review', 'Draft', 'Approve'];
  const stage =
    status === 'APPROVED'
      ? 5
      : status === 'DRAFT_READY'
        ? 4
        : status === 'REVIEWED'
          ? 3
          : status === 'NEEDS_REVIEW'
            ? 2
            : 1;
  return labels.map((label, index) => ({
    label,
    state: index < stage ? 'done' : index === stage ? 'current' : 'upcoming',
  }));
}

function nextStep(status: string): string {
  switch (status) {
    case 'FAILED':
      return 'Retry analysis. The previous attempt did not save an opportunity.';
    case 'PROCESSING':
      return 'Analysis is in progress.';
    case 'NEEDS_REVIEW':
      return 'Check the evidence, then confirm review. Correct a field first if a flag blocks it.';
    case 'REVIEWED':
      return 'Generate a reply from the reviewed record. It will not be sent.';
    case 'DRAFT_READY':
      return 'Save any edits, then approve that exact revision.';
    case 'APPROVED':
      return 'The approved snapshot is locked.';
    case 'ARCHIVED':
      return 'This message is archived.';
    default:
      return 'Analyze the email. Unknown values stay unknown.';
  }
}

function provenanceLabel(value: string | undefined): string {
  if (!value) return '';
  if (value === 'supported' || value === 'unverified' || value === 'user') return ` · ${PROVENANCE_LABELS[value]}`;
  return ` · ${value}`;
}