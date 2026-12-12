import { useEffect, useRef, useState } from 'preact/hooks';
import { accounts, GOOGLE_CLIENT_ID, loadGoogle, useAccount } from '../account.ts';
import { lang, t } from '../i18n/index.ts';
import { type Summary, sync, useSync } from '../sync.ts';
import { NavIcon } from './icons.tsx';

const describe = (s: Summary) => (s.last === null ? t('No lessons yet') : t('Lessons: {n}, last on {date}', { n: s.lessons, date: new Date(s.last).toLocaleDateString() }));

/** Google names Chinese by region; the other languages of the app use the same codes. */
const googleLocale = (code: string) => (code === 'zh' ? 'zh-CN' : code);

type Tone = 'out' | 'ok' | 'busy' | 'off' | 'choose';

/** The person: a ring in the colours of the kit, with a dot for how syncing is going. */
function Avatar({ tone, big }: { tone: Tone; big?: boolean }) {
  return (
    <span class={`avatar ${big ? 'big' : ''}`} data-tone={tone} aria-hidden="true">
      <span class="avatar-ring" />
      <span class="avatar-disc">
        <NavIcon page="user" />
      </span>
      <i class="avatar-dot" />
    </span>
  );
}

/** Optional sign-in, always at hand in the corner. Without it nothing leaves the browser. */
export function AccountMenu() {
  const account = useAccount();
  const state = useSync();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const chip = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const google = useRef<HTMLDivElement>(null);
  const signedIn = account.status === 'in';
  const language = lang();
  const tone: Tone = !signedIn ? 'out' : state.status === 'conflict' ? 'choose' : state.status === 'error' ? 'off' : state.status === 'syncing' ? 'busy' : 'ok';
  const status = { out: '', ok: t('Synced'), busy: t('Syncing…'), off: t('Not synced'), choose: t('Choose which to keep') }[tone];

  // On a wide screen the menu is fixed in the corner, so it is set just above the chip; in the top bar it follows the chip by itself.
  // (It fades in, so the first frame before it is placed isn't seen.)
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const menu = pop.current;
      const button = chip.current;
      if (!menu || !button) return;
      if (getComputedStyle(menu).position !== 'fixed') {
        menu.style.right = menu.style.bottom = '';
        return;
      }
      const box = button.getBoundingClientRect();
      menu.style.right = `${Math.max(8, window.innerWidth - box.right)}px`;
      menu.style.bottom = `${window.innerHeight - box.top + 8}px`;
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, signedIn]);

  // Ask who is signed in only when the menu is opened (a device that never signed in is not asked at all).
  useEffect(() => {
    if (open) void accounts.refresh();
  }, [open]);

  // Two copies of the progress that differ need a decision, so the menu opens by itself once.
  useEffect(() => {
    if (state.status === 'conflict') setOpen(true);
  }, [state.status]);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      chip.current?.focus();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const away = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!pop.current?.contains(target) && !chip.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', away);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', away);
    };
  }, [open]);

  // Google's button is fetched only for someone who opens the menu while signed out. Google fills the
  // element itself, so it is emptied again whenever it is not wanted.
  useEffect(() => {
    const holder = google.current;
    if (!open || account.status !== 'out' || !holder) return;
    let live = true;
    loadGoogle()
      .then((api) => {
        if (!live) return;
        api.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: async ({ credential }) => setMessage((await accounts.signIn(credential)) ? '' : t('Sign-in failed. Try again.')),
        });
        api.renderButton(holder, { type: 'standard', theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: 252, locale: googleLocale(language) });
      })
      .catch(() => live && setMessage(t('Sign-in is not available right now.')));
    return () => {
      live = false;
      holder.replaceChildren();
    };
  }, [open, account.status, language]);

  return (
    <div class="acct">
      <button type="button" class="acct-chip" ref={chip} data-testid="account-chip" aria-expanded={open} aria-controls="account-menu" onClick={() => setOpen(!open)}>
        <Avatar tone={tone} />
        <span class="acct-text">
          <span class="acct-name">{signedIn ? t('Account') : t('Sign in')}</span>
          {status && <span class="acct-status">{status}</span>}
        </span>
      </button>
      {open && (
        <div class="acct-pop" id="account-menu" role="dialog" aria-label={t('Account')} ref={pop}>
          {signedIn ? (
            <div key="in">
              <div class="acct-head">
                <Avatar tone={tone} big />
                <div>
                  <p class="acct-title">{t('Signed in with Google.')}</p>
                  <p class="muted small" role="status">
                    {state.status === 'syncing' && t('Syncing…')}
                    {state.status === 'error' && t('Could not reach the server. It will try again.')}
                    {(state.status === 'ok' || state.status === 'idle') && t('Your progress is backed up and in step across your devices.')}
                  </p>
                </div>
              </div>
              {state.status === 'conflict' && state.conflict && (
                <div class="notice acct-choice" role="alert">
                  <p>{t('This device and your account both have progress the other does not. Choose which to keep.')}</p>
                  <p class="small">
                    <strong>{t('On your account')}</strong>
                    <br />
                    {describe(state.conflict.account)}
                  </p>
                  <p class="small">
                    <strong>{t('On this device')}</strong>
                    <br />
                    {describe(state.conflict.device)}
                  </p>
                  <div class="acct-actions">
                    <button type="button" onClick={() => confirm(t("Replace the progress on this device with your account's?")) && void sync.keepAccount()}>
                      {t("Keep the account's progress")}
                    </button>
                    <button type="button" onClick={() => confirm(t("Replace the progress on your account with this device's?")) && void sync.keepDevice()}>
                      {t("Keep this device's progress")}
                    </button>
                  </div>
                </div>
              )}
              {account.accountId && (
                <div class="acct-id">
                  <code>{t('Account ID: {id}', { id: account.accountId })}</code>
                  <span class="muted small">{t('Quote this if you write to ask for help with your account.')}</span>
                </div>
              )}
              <div class="acct-actions">
                <button type="button" onClick={async () => setMessage((await accounts.signOut()) ? '' : t('Sign-in is not available right now.'))}>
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
            </div>
          ) : (
            <div key="out">
              <div class="acct-head">
                <Avatar tone="out" big />
                <p class="acct-title">{t('Account')}</p>
              </div>
              <p class="muted small">{t('Sign in with Google to back up your progress and keep it in step across devices. It is optional: without it, everything stays in this browser.')}</p>
              {account.status === 'unavailable' ? <p class="muted small">{t('Sign-in is not available right now.')}</p> : <div class="acct-google" ref={google} />}
            </div>
          )}
          <p class="acct-foot">
            <a href="privacy.html" target="_blank" rel="noreferrer">{t('Privacy policy')}</a>
          </p>
          <span role="status" class="small">{message}</span>
        </div>
      )}
    </div>
  );
}
