import { FormEvent, useRef, useState } from 'react';
import { useGetCredentialsQuery, useSaveCredentialsMutation } from './plaidIntegrationApi';
import { formatTimestamp } from './components/formatting';

const UPDATE_SECRET_LABEL = 'New secret (leave blank to keep current)';

/** Field errors from a 422 body, which never echoes the input. */
function errorMessages(error: unknown): string[] {
  const data = (error as { data?: { message?: unknown; errors?: Record<string, unknown> } } | undefined)?.data;
  const messages: string[] = [];
  if (data?.errors && typeof data.errors === 'object') {
    for (const list of Object.values(data.errors)) {
      if (Array.isArray(list)) {
        for (const message of list) if (typeof message === 'string') messages.push(message);
      }
    }
  }
  if (messages.length === 0) messages.push('Your keys could not be saved.');
  return messages;
}

/**
 * The user's own Plaid keys (FR-029, FR-030; research R9 "Secret entry",
 * following life-log's ServiceCredentialForm).
 *
 * The client id and secret inputs are uncontrolled and cleared after every
 * save, so neither stays in the DOM. The mutation is reset as soon as it
 * settles, because RTK keeps a mutation's arguments (the secret) in the
 * store until then. Route element: takes no props.
 */
export function PlaidSettings() {
  const { data: credentials, isLoading } = useGetCredentialsQuery();
  const [saveCredentials, { isLoading: saving, reset }] = useSaveCredentialsMutation();

  const clientIdRef = useRef<HTMLInputElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);
  const [environment, setEnvironment] = useState<string | null>(null);
  const [redirectUri, setRedirectUri] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const configured = credentials?.configured === true ? credentials : null;
  const currentEnvironment = environment ?? configured?.environment ?? 'sandbox';
  const currentRedirect = redirectUri ?? configured?.redirect_uri ?? '';

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors([]);
    setSaved(false);

    const payload = {
      environment: currentEnvironment,
      client_id: clientIdRef.current?.value ?? '',
      secret: secretRef.current?.value ?? '',
      redirect_uri: currentRedirect.trim() === '' ? null : currentRedirect.trim(),
    };

    try {
      await saveCredentials(payload).unwrap();
      if (clientIdRef.current) clientIdRef.current.value = '';
      if (secretRef.current) secretRef.current.value = '';
      setEnvironment(null);
      setRedirectUri(null);
      setSaved(true);
    } catch (error) {
      setErrors(errorMessages(error));
      if (secretRef.current) secretRef.current.value = '';
    } finally {
      reset();
    }
  }

  if (isLoading) {
    return (
      <section className="section">
        <p>Loading…</p>
      </section>
    );
  }

  return (
    <section className="section">
      <div className="container" style={{ maxWidth: '40rem' }}>
        <h1 className="title">Plaid settings</h1>
        <p className="subtitle is-6 has-text-grey">
          Enter the keys from your own Plaid dashboard. They are stored encrypted on your Clarion node and are never shown again.
        </p>

        {configured && (
          <div className="notification is-info is-light" data-testid="stored-keys">
            <p className="has-text-weight-semibold mb-1">Keys on file</p>
            <p>Environment: {configured.environment}</p>
            {configured.client_id_last4 && <p>Client ID ending in {configured.client_id_last4}</p>}
            {configured.has_secret && (
              <p>
                A secret is stored
                {configured.secret_updated_at ? ` (updated ${formatTimestamp(configured.secret_updated_at)})` : ''}.
              </p>
            )}
          </div>
        )}

        <form onSubmit={onSubmit} className="box" autoComplete="off" noValidate>
          <div className="field">
            <label htmlFor="plaid-environment" className="label">Environment</label>
            <div className="control">
              <div className="select is-fullwidth">
                <select
                  id="plaid-environment"
                  value={currentEnvironment}
                  onChange={(e) => setEnvironment(e.target.value)}
                >
                  <option value="sandbox">sandbox</option>
                  <option value="production">production</option>
                </select>
              </div>
            </div>
            <p className="help">Use sandbox to try things out with Plaid's test banks.</p>
          </div>

          <div className="field">
            <label htmlFor="plaid-client-id" className="label">Client ID</label>
            <div className="control">
              <input id="plaid-client-id" ref={clientIdRef} type="text" autoComplete="off" className="input" />
            </div>
          </div>

          <div className="field">
            <label htmlFor="plaid-secret" className="label">
              {configured?.has_secret ? UPDATE_SECRET_LABEL : 'Secret'}
            </label>
            <div className="control">
              <input id="plaid-secret" ref={secretRef} type="password" autoComplete="new-password" className="input" />
            </div>
            <p className="help">The secret for the environment chosen above.</p>
          </div>

          <div className="field">
            <label htmlFor="plaid-redirect-uri" className="label">OAuth redirect URI (optional)</label>
            <div className="control">
              <input
                id="plaid-redirect-uri"
                type="text"
                inputMode="url"
                value={currentRedirect}
                onChange={(e) => setRedirectUri(e.target.value)}
                className="input"
                placeholder="https://your-node/clarion-app/plaid-integration/oauth-return"
              />
            </div>
            <p className="help">Only needed for banks that use their own login page. It must also be registered in your Plaid dashboard.</p>
          </div>

          {errors.length > 0 && (
            <div className="notification is-danger is-light">
              <ul role="alert">
                {errors.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </div>
          )}
          {saved && <div className="notification is-success is-light">Your keys were saved.</div>}

          <div className="field">
            <div className="control">
              <button type="submit" disabled={saving} className={`button is-primary${saving ? ' is-loading' : ''}`}>
                Save
              </button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}

export default PlaidSettings;
