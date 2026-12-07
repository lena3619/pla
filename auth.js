import { projectUrl, publishableKey } from './config.js';

function readRecoveryLink(location, history) {
  const url = new URL(location.href);
  if (url.hash.startsWith('#recover?')) {
    const tokenHash = new URLSearchParams(url.hash.slice('#recover?'.length)).get('token_hash');
    url.hash = '';
    history.replaceState(null, '', url);
    return tokenHash && tokenHash.length <= 512 ? { tokenHash } : false;
  }

  const hashError = new URLSearchParams(url.hash.slice(1)).get('error_code');
  if (!url.searchParams.has('code') && !url.searchParams.has('error_code') && !hashError) return null;
  const code = url.searchParams.get('code');
  url.searchParams.delete('code');
  url.searchParams.delete('error');
  url.searchParams.delete('error_code');
  url.searchParams.delete('error_description');
  if (hashError) url.hash = '';
  history.replaceState(null, '', url);
  return code && code.length <= 512 ? { code } : false;
}

export function startCloud({ open, close, recoveryAddress }) {
  const gate = document.querySelector('#auth-gate');
  const shell = document.querySelectorAll('.sidebar, .workspace');
  const sdk = globalThis.supabase;
  const validUrl = /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(projectUrl);
  const validKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey);
  const securePage = location.protocol === 'https:' ||
    (location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname));
  let recoveryLink = readRecoveryLink(location, history);
  let client;
  let recoveryClient;
  let view = 'loading';
  let openedUser;
  let busy = false;
  const loginAddress = recoveryAddress ?? (location.origin + location.pathname);
  const key = 'pla-session-' + projectUrl.replace(/[^a-z0-9]/g, '');
  const recoveryKey = key + '-recovery';
  const verifierKey = recoveryKey + '-code-verifier';
  const storage = {
    getItem(name) { return window.localStorage.getItem(name); },
    setItem(name, value) { window.localStorage.setItem(name, value); },
    removeItem(name) { window.localStorage.removeItem(name); },
  };

  function createRecoveryClient() {
    // Only the PKCE verifier survives opening the email in a new tab of this browser.
    const memory = new Map();
    return sdk.createClient(projectUrl, publishableKey, {
      auth: {
        storageKey: recoveryKey,
        storage: {
          getItem(name) { return name === verifierKey ? storage.getItem(name) : memory.get(name) ?? null; },
          setItem(name, value) {
            if (name === verifierKey) storage.setItem(name, value);
            else memory.set(name, value);
          },
          removeItem(name) {
            if (name === verifierKey) storage.removeItem(name);
            else memory.delete(name);
          },
        },
        autoRefreshToken: false,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
    });
  }

  function display(next, message = '', focus = false) {
    view = next;
    gate.hidden = next === 'app';
    for (const element of shell) element.hidden = next !== 'app';
    if (gate.hidden) return;
    for (const panel of gate.querySelectorAll('[data-auth-view]')) panel.hidden = panel.dataset.authView !== next;
    gate.querySelector('#auth-status').textContent = message;
    if (focus) gate.focus();
  }

  async function openOwner(session) {
    if (!session) {
      close();
      openedUser = undefined;
      display('login');
      return;
    }
    try {
      await open(client, session);
      openedUser = session.user.id;
      display('app');
    } catch (error) {
      openedUser = undefined;
      close();
      display('login', error.message, true);
    }
  }

  async function signOut() {
    if (busy) return;
    busy = true;
    openedUser = undefined;
    close();
    display('login', '', true);
    if (!client) {
      busy = false;
      return;
    }
    let complete = false;
    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      complete = !error;
    } catch {
      // Clear local tokens even when Supabase cannot be reached.
    }
    try {
      storage.removeItem(key);
      display('login', complete ? 'Вы вышли.' : 'Вход в этом браузере закрыт. Сервер не подтвердил завершение сеанса.');
    } catch {
      display('login', 'Браузер не подтвердил очистку сеанса. Закройте страницу и очистите данные сайта.');
    } finally {
      busy = false;
    }
  }

  gate.addEventListener('click', event => {
    const button = event.target.closest('[data-auth-go]');
    if (button && !busy) display(button.dataset.authGo, '', true);
  });

  gate.addEventListener('submit', async event => {
    const form = event.target;
    event.preventDefault();
    if (busy || !client) return;
    const step = form.dataset.authForm;
    if (step !== view) return;
    busy = true;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    const values = new FormData(form);
    const notify = message => gate.querySelector('#auth-status').textContent = message;
    try {
      if (step === 'login') {
        const { data, error } = await client.auth.signInWithPassword({
          email: values.get('email').trim(), password: values.get('password'),
        });
        if (error || !data.session) notify('Войти не удалось. Проверьте адрес, пароль и соединение.');
        else await openOwner(data.session);
      } else if (step === 'reset') {
        const requestClient = createRecoveryClient();
        await requestClient.auth.resetPasswordForEmail(values.get('email').trim(), { redirectTo: loginAddress });
        notify('Если отправка доступна для этого адреса, письмо придёт на почту. Проверьте папку «Спам».');
      } else if (step === 'verify') {
        if (!recoveryLink) return;
        const { code, tokenHash } = recoveryLink;
        if (code && !storage.getItem(verifierKey)) {
          display('reset', 'Откройте письмо в том же браузере, где запросили смену пароля, или запросите новое письмо.', true);
          return;
        }
        recoveryClient = createRecoveryClient();
        const { data, error } = code
          ? await recoveryClient.auth.exchangeCodeForSession(code)
          : await recoveryClient.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash });
        if (error || !data.session) {
          recoveryClient = undefined;
          display('reset', 'Ссылка недействительна или истекла. Запросите новое письмо.', true);
        } else {
          const { error: denied } = await recoveryClient.rpc('pla_program_read');
          if (denied) {
            await recoveryClient.auth.signOut({ scope: 'local' });
            recoveryClient = undefined;
            display('reset', 'Для этого аккаунта восстановление недоступно.', true);
          } else display('password', '', true);
        }
      } else if (step === 'password' && recoveryClient) {
        if (values.get('password') !== values.get('confirmation')) {
          notify('Пароли не совпадают.');
          return;
        }
        const { error } = await recoveryClient.auth.updateUser({ password: values.get('password') });
        if (error) notify('Не удалось изменить пароль. Проверьте требования к паролю или запросите новую ссылку.');
        else {
          const completedRecovery = recoveryClient;
          recoveryClient = undefined;
          await completedRecovery.auth.signOut({ scope: 'local' }).catch(() => {});
          await client.auth.signOut({ scope: 'local' }).catch(() => {});
          display('login', 'Пароль изменён. Войдите с новым паролем.', true);
        }
      }
    } catch {
      notify('Связь с облаком не подтверждена. Проверьте сеть и повторите действие.');
    } finally {
      for (const input of form.querySelectorAll('input[type="password"]')) input.value = '';
      button.disabled = false;
      busy = false;
    }
  });

  window.addEventListener('hashchange', () => {
    if (!client || busy || !location.hash.startsWith('#recover?')) return;
    recoveryLink = readRecoveryLink(location, history);
    recoveryClient = undefined;
    openedUser = undefined;
    close();
    display(recoveryLink ? 'verify' : 'reset', recoveryLink ? '' : 'Ссылка неполная. Запросите новое письмо.', true);
  });

  async function initialize() {
    if (!securePage || !validUrl || !validKey || !sdk?.createClient) {
      display('setup', !securePage
        ? 'Откройте проект через локальный сервер или по HTTPS. Инструкция находится в README.'
        : 'Заполните адрес проекта и публичный ключ в web/js/config.js по инструкции README.');
      return;
    }
    try {
      client = sdk.createClient(projectUrl, publishableKey, {
        auth: { storage, storageKey: key, detectSessionInUrl: false, flowType: 'pkce' },
      });
      if (recoveryLink !== null) {
        display(recoveryLink ? 'verify' : 'reset', recoveryLink ? '' : 'Ссылка недействительна или истекла. Запросите новое письмо.');
        return;
      }
      client.auth.onAuthStateChange((event, session) => {
        if (view === 'app' && (!session || session.user.id !== openedUser)) {
          openedUser = undefined;
          close();
          display('login', 'Сеанс завершён или аккаунт изменился. Войдите заново.');
        }
      });
      const { data, error } = await client.auth.getSession();
      if (error) display('login', 'Не удалось восстановить сеанс. Войдите заново.');
      else await openOwner(data.session);
    } catch {
      display('login', 'Не удалось открыть сеанс. Проверьте соединение и доступ браузера к данным сайта.');
    }
  }

  initialize();
  return { signOut };
}
