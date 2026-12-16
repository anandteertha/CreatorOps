import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiClientError, api } from '../api';
import { useAppState } from '../app-state';

const EMPTY = {
  senderName: '',
  senderEmail: '',
  subject: '',
  body: '',
  externalMessageId: '',
  receivedAt: '',
};

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { notify, bump } = useAppState();
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function update(key: keyof typeof EMPTY, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.importEmail({
        senderName: form.senderName.trim() || null,
        senderEmail: form.senderEmail.trim(),
        subject: form.subject.trim(),
        body: form.body,
        externalMessageId: form.externalMessageId.trim() || null,
        ...(form.receivedAt ? { receivedAt: new Date(form.receivedAt).toISOString() } : {}),
      });
      bump();
      if (result.duplicate) {
        notify('This message is already in the inbox. Opened the existing email.');
      } else {
        notify('Email imported. No message was sent.');
      }
      navigate(`/emails/${result.email.id}`);
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="import-title">Import a synthetic email</h2>
        <p className="muted">Paste a fictional message. CreatorOps stores it locally and does not send email.</p>
        {error ? <div className="alert">{error}</div> : null}
        <form className="form-grid" onSubmit={(event) => void submit(event)}>
          <label className="field">
            Sender name
            <input value={form.senderName} onChange={(event) => update('senderName', event.target.value)} />
          </label>
          <label className="field">
            Sender email
            <input
              type="email"
              required
              value={form.senderEmail}
              onChange={(event) => update('senderEmail', event.target.value)}
            />
          </label>
          <label className="field">
            Subject
            <input required value={form.subject} onChange={(event) => update('subject', event.target.value)} />
          </label>
          <label className="field">
            Body
            <textarea required value={form.body} onChange={(event) => update('body', event.target.value)} />
          </label>
          <label className="field">
            External message ID
            <input
              value={form.externalMessageId}
              onChange={(event) => update('externalMessageId', event.target.value)}
            />
          </label>
          <label className="field">
            Received at
            <input
              type="datetime-local"
              value={form.receivedAt}
              onChange={(event) => update('receivedAt', event.target.value)}
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save import'}
            </button>
            <button type="button" className="secondary" onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
