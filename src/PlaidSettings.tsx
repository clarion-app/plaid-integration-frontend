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
    return <div className="p-4">Loading…</div>;
  }

  return (
    <div className="p-4 max-w-xl">
      <h1 className="text-2xl font-bold mb-2">Plaid settings</h1>
      <p className="text-sm text-gray-600 mb-4">
        Enter the keys from your own Plaid dashboard. They are stored encrypted on your Clarion node and are never shown again.
      </p>

      {configured && (
        <div className="mb-4 rounded border p-3 text-sm" data-testid="stored-keys">
          <div>Environment: {configured.environment}</div>
          {configured.client_id_last4 && <div>Client ID ending in {configured.client_id_last4}</div>}
          {configured.has_secret && (
            <div>
              A secret is stored
              {configured.secret_updated_at ? ` (updated ${formatTimestamp(configured.secret_updated_at)})` : ''}.
            </div>
          )}
        </div>
      )}

      <form onSubmit={onSubmit} className="space-y-3" autoComplete="off" noValidate>
        <div>
          <label htmlFor="plaid-environment" className="block text-sm font-medium">Environment</label>
          <select
            id="plaid-environment"
            value={currentEnvironment}
            onChange={(e) => setEnvironment(e.target.value)}
            className="border rounded p-1"
          >
            <option value="sandbox">sandbox</option>
            <option value="production">production</option>
          </select>
        </div>

        <div>
          <label htmlFor="plaid-client-id" className="block text-sm font-medium">Client ID</label>
          <input id="plaid-client-id" ref={clientIdRef} type="text" autoComplete="off" className="border rounded p-1 w-full" />
        </div>

        <div>
          <label htmlFor="plaid-secret" className="block text-sm font-medium">
            {configured?.has_secret ? UPDATE_SECRET_LABEL : 'Secret'}
          </label>
          <input id="plaid-secret" ref={secretRef} type="password" autoComplete="new-password" className="border rounded p-1 w-full" />
        </div>

        <div>
          <label htmlFor="plaid-redirect-uri" className="block text-sm font-medium">OAuth redirect URI (optional)</label>
          <input
            id="plaid-redirect-uri"
            type="text"
            inputMode="url"
            value={currentRedirect}
            onChange={(e) => setRedirectUri(e.target.value)}
            className="border rounded p-1 w-full"
          />
        </div>

        {errors.length > 0 && (
          <ul role="alert" className="text-sm text-red-700">
            {errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
        {saved && <p className="text-sm text-green-700">Your keys were saved.</p>}

        <button type="submit" disabled={saving} className="rounded bg-blue-600 px-3 py-1 text-white">
          Save
        </button>
      </form>
    </div>
  );
}

export default PlaidSettings;
