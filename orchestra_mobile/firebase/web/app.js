// The privacy page: the language, deleting a maestro's account, and requests from people without one.
// It uses the same web interface and the same rules (firebase/database.rules.json) as the app.
'use strict';
const key = 'AIzaSyAGll9WLQop-d91tnyjT0JoUeuaHgxhFfc'; // names the project; it is no secret
const identity = 'https://identitytoolkit.googleapis.com/v1/accounts:';
const database = 'https://maestro-desk-eu-default-rtdb.europe-west1.firebasedatabase.app/';

const texts = {
  working: ['جارٍ التنفيذ…', 'Working…'],
  offline: ['تعذّر الاتصال. تحقق من الإنترنت وحاول مرة أخرى. لم يُؤكَّد الحذف.', 'No connection. Check the internet and try again. The deletion is not confirmed.'],
  notSent: ['تعذّر إرسال الطلب. تحقق من الإنترنت وحاول مرة أخرى.', 'The request could not be sent. Check the internet and try again.'],
  wrong: ['البريد الإلكتروني أو كلمة المرور غير صحيحة.', 'The email or the password is wrong.'],
  many: ['محاولات كثيرة. انتظر بضع دقائق ثم حاول مرة أخرى.', 'Too many tries. Wait a few minutes and try again.'],
  confirm: ['ضع علامة على مربع التأكيد أولاً.', 'Tick the confirmation box first.'],
  fill: ['املأ الحقول المطلوبة.', 'Fill in the required fields.'],
  deleted: ['حُذف حسابك وكل أوركسترا أسستها.', 'Your account and the orchestras you founded are deleted.'],
  sent: ['وصل طلبك. رقمه: ', 'Your request has arrived. Its number: '],
  reset: ['إذا كان هناك حساب بهذا البريد فسيصلك رابط لتعيين كلمة مرور جديدة.', 'If there is an account with this email, a link to set a new password is on its way.'],
  email: ['اكتب بريدك الإلكتروني أولاً.', 'Enter your email first.'],
};
const byId = (id) => document.getElementById(id);
const say = (name) => texts[name][document.body.dataset.lang === 'ar' ? 0 : 1];

function setLanguage(language) {
  document.body.dataset.lang = language;
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  document.title = language === 'ar' ? 'سياسة الخصوصية وحذف الحساب – منصة المايسترو' : 'Privacy policy and account deletion – Maestro Desk';
  for (const answer of document.querySelectorAll('.answer')) answer.textContent = '';
}

class Problem extends Error {}

async function ask(url, method, body) {
  const response = await fetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? {} : { 'Content-Type': 'application/json' } });
  const answer = await response.json().catch(() => null);
  if (response.ok) return answer;
  const code = String(answer?.error?.message ?? '');
  if (/^(INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_EMAIL|USER_DISABLED)/.test(code)) throw new Problem('wrong');
  if (code.startsWith('TOO_MANY_ATTEMPTS')) throw new Problem('many');
  const error = new Error(`${response.status} ${code}`);
  error.status = response.status;
  throw error;
}
const account = (action, body) => ask(`${identity}${action}?key=${key}`, 'POST', { ...body, returnSecureToken: true });
const data = (token) => (method, path, body) => ask(`${database}${path}.json?auth=${encodeURIComponent(token)}`, method, body);

/** The same steps as "Delete the account" in the app (Cloud.deleteAccount). */
async function deleteAccount(email, password) {
  const { idToken, localId: uid } = await account('signInWithPassword', { email, password });
  const db = data(idToken);
  for (const id of Object.keys((await db('GET', `users/${uid}`)) ?? {})) {
    let info;
    try {
      info = await db('GET', `orchestras/${id}/info`);
    } catch (error) {
      if (error.status === 401) continue; // no longer a member
      throw error;
    }
    if (info?.owner === uid) {
      await db('PATCH', '', { [`files/${id}`]: null, [`codes/${info.code}`]: null, [`orchestras/${id}`]: null });
    } else {
      await db('PATCH', `orchestras/${id}`, { [`seen/${uid}`]: null });
      await db('PUT', `orchestras/${id}/members/${uid}`, null);
    }
  }
  await db('PUT', `users/${uid}`, null);
  await account('delete', { idToken });
}

async function sendRequest(request) {
  const { idToken } = await account('signUp', {}); // the database only takes signed requests; this sign-in is removed again
  try {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    await data(idToken)('PUT', `deletionRequests/${id}`, { ...request, at: { '.sv': 'timestamp' } });
    return id;
  } finally {
    await account('delete', { idToken }).catch(() => {});
  }
}

/** Runs what a button asks for, once at a time, and shows how it went. */
async function run(form, work, failed) {
  const answer = form.querySelector('.answer');
  const buttons = form.querySelectorAll('button');
  const show = (text, kind = '') => {
    answer.textContent = text;
    answer.className = `answer ${kind}`;
  };
  buttons.forEach((b) => (b.disabled = true));
  show(say('working'));
  try {
    show(await work(), 'good');
    return true;
  } catch (error) {
    show(say(error instanceof Problem ? error.message : failed), 'bad');
    return false;
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

byId('language').addEventListener('click', () => setLanguage(document.body.dataset.lang === 'ar' ? 'en' : 'ar'));
setLanguage(new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ar');

byId('delete-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const done = await run(form, async () => {
    const email = byId('email').value.trim(), password = byId('password').value;
    if (!email || !password) throw new Problem('fill');
    if (!byId('sure').checked) throw new Problem('confirm');
    await deleteAccount(email, password);
    return say('deleted');
  }, 'offline');
  if (done) form.reset();
});

byId('forgot').addEventListener('click', () => run(byId('delete-form'), async () => {
  const email = byId('email').value.trim();
  if (!email) throw new Problem('email');
  try {
    await account('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  } catch (error) {
    if (!(error instanceof Problem) || error.message !== 'wrong') throw error; // whether there is an account is not told
  }
  return say('reset');
}, 'notSent'));

byId('request-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const done = await run(form, async () => {
    const value = (id) => byId(id).value.trim();
    if (value('contact').length < 5 || !value('message')) throw new Problem('fill');
    const id = await sendRequest({
      contact: value('contact'), name: value('name'), orchestra: value('orchestra'), message: value('message'), language: document.body.dataset.lang,
    });
    return say('sent') + id.slice(0, 8);
  }, 'notSent');
  if (done) form.reset();
});
