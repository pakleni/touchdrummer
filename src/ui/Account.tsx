import { useEffect, useRef, useState } from 'preact/hooks';
import { accounts, GOOGLE_CLIENT_ID, loadGoogle, useAccount } from '../account.ts';
import { t } from '../i18n/index.ts';
import { type Summary, sync, useSync } from '../sync.ts';

const describe = (s: Summary) => (s.last === null ? t('No lessons yet') : t('Lessons: {n}, last on {date}', { n: s.lessons, date: new Date(s.last).toLocaleDateString() }));

/** Optional sign-in. Without it nothing leaves the browser. */
export function AccountSection() {
  const account = useAccount();
  const state = useSync();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const button = useRef<HTMLDivElement>(null);

  // Ask who is signed in only when the section is opened.
  useEffect(() => {
    if (open) void accounts.refresh();
  }, [open]);

  // Google's button is fetched only for someone who opens this section while signed out.
  useEffect(() => {
    if (!open || account.status !== 'out' || !button.current) return;
    let live = true;
    loadGoogle()
      .then((google) => {
        if (!live || !button.current) return;
        google.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: async ({ credential }) => setMessage((await accounts.signIn(credential)) ? '' : t('Sign-in failed. Try again.')),
        });
        google.renderButton(button.current, { type: 'standard', theme: 'outline', size: 'large', text: 'signin_with' });
      })
      .catch(() => live && setMessage(t('Sign-in is not available right now.')));
    return () => void (live = false);
  }, [open, account.status]);

  return (
    <details class="more" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{t('Account')}</summary>
      {account.status === 'in' ? (
        <>
          <p class="muted small">{t('Signed in with Google.')}</p>
          {account.accountId && (
            <p class="muted small">
              {t('Account ID: {id}', { id: account.accountId })} {t('Quote this if you write to ask for help with your account.')}
            </p>
          )}
          {state.status === 'syncing' && <p class="muted small">{t('Syncing…')}</p>}
          {state.status === 'ok' && <p class="muted small">{t('Your progress is backed up and in step across your devices.')}</p>}
          {state.status === 'error' && <p class="muted small">{t('Could not reach the server. It will try again.')}</p>}
          {state.status === 'conflict' && state.conflict && (
            <div class="notice" role="alert">
              <p>{t('This device and your account both have progress the other does not. Choose which to keep.')}</p>
              <p class="small">{t('On your account')}: {describe(state.conflict.account)}</p>
              <p class="small">{t('On this device')}: {describe(state.conflict.device)}</p>
              <div class="row">
                <button type="button" onClick={() => confirm(t("Replace the progress on this device with your account's?")) && void sync.keepAccount()}>
                  {t("Keep the account's progress")}
                </button>
                <button type="button" onClick={() => confirm(t("Replace the progress on your account with this device's?")) && void sync.keepDevice()}>
                  {t("Keep this device's progress")}
                </button>
              </div>
            </div>
          )}
          <div class="row">
            <button
              type="button"
              onClick={async () => setMessage((await accounts.signOut()) ? t('Signed out.') : t('Sign-in is not available right now.'))}
            >
              {t('Sign out')}
            </button>
            <button
              type="button"
              class="danger"
              onClick={async () => {
                if (!confirm(t('Delete your account and everything stored for it on the server? The data in this browser is kept.'))) return;
                setMessage((await accounts.remove()) ? t('Account deleted.') : t('Sign-in is not available right now.'));
              }}
            >
              {t('Delete account')}
            </button>
          </div>
        </>
      ) : (
        <>
          <p class="muted small">{t('Sign in with Google to back up your progress and keep it in step across devices. It is optional: without it, everything stays in this browser.')}</p>
          {account.status === 'unavailable' ? <p class="muted small">{t('Sign-in is not available right now.')}</p> : <div ref={button} />}
        </>
      )}
      <p class="muted small">
        <a href="privacy.html" target="_blank" rel="noreferrer">{t('Privacy policy')}</a>
      </p>
      <span role="status">{message}</span>
    </details>
  );
}
