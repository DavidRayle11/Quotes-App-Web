import { dailyQuote, easternDate, newLibrary, validateLibrary } from './model.mjs';

const get = (id) => document.getElementById(id);
const read = (key, fallback) => JSON.parse(localStorage.getItem(key)) ?? fallback;
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const localKey = 'quotes-app-local';
const connectionKey = 'quotes-app-github';
const editor = get('editor');
const settings = get('connection');
let connection = read(connectionKey, null);
let library = read(localKey, newLibrary());
let editing = null;
let concealed = false;
let registration;
let publicKey;
let connected = false;
const routes = ['today', 'library', 'add', 'settings'];

function showStatus(message) {
  get('status').textContent = message;
}

function githubRepo(repo) {
  return 'https://api.github.com/repos/' + repo;
}

async function github(config, path, options = {}) {
  return fetch(githubRepo(config.repo) + path, {
    ...options,
    cache: 'no-store',
    headers: {
      Authorization: 'Bearer ' + config.token,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
  });
}

function encode(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

async function load(config, name) {
  const response = await github(config, '/contents/' + name);
  if (response.status === 404 && name === 'quotes.json') {
    return { data: newLibrary() };
  }
  if (!response.ok) throw new Error('GitHub could not read ' + name + ' (' + response.status + ').');
  const file = await response.json();
  if (file.encoding !== 'base64') throw new Error('The data file exceeds GitHub’s inline file size limit.');
  const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0))));
  return { data, sha: file.sha };
}

async function updateRemote(config, change) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data, sha } = await load(config, 'quotes.json');
    const next = change(validateLibrary(data));
    const response = await github(config, '/contents/quotes.json', {
      method: 'PUT',
      body: JSON.stringify({ message: 'Update private Quotes App data', content: encode(next), sha }),
    });
    if (response.ok) return next;
    if (response.status !== 409 && response.status !== 422) {
      throw new Error('GitHub could not save the update (' + response.status + ').');
    }
  }
  throw new Error('GitHub could not save the update. Check your token permissions or try again.');
}

async function changeLibrary(change) {
  if (connection) library = await updateRemote(connection, change);
  else {
    const next = change(read(localKey, newLibrary()));
    write(localKey, next);
    library = next;
  }
  render();
}

function element(tag, text, className) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (className) item.className = className;
  return item;
}

const category = (entry) => entry.kind === 'verse' ? 'Bible verse' : 'Quote';
const normalize = (text) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function render() {
  const day = easternDate();
  const current = library.daily?.day === day
    ? library.daily.quote : dailyQuote(library.quotes, day);
  get('today-category').textContent = current ? category(current) : '';
  get('today-text').textContent = current
    ? (concealed ? 'Recite it from memory, then reveal the verse.' : current.text)
    : 'Add a quote or Bible verse to get started.';
  get('today-source').textContent = current?.source || '';
  get('practice').hidden = current?.kind !== 'verse';
  get('practice').textContent = concealed ? 'Reveal verse' : 'Hide for practice';

  const terms = normalize(get('search').value).split(' ').filter(Boolean);
  const filter = get('filter').value;
  const matches = library.quotes.filter((entry) =>
    (!filter || entry.kind === filter) &&
    terms.every((term) => normalize(entry.text + ' ' + entry.source).includes(term))
  ).reverse();
  get('count').textContent = matches.length + (matches.length === 1 ? ' entry' : ' entries');
  get('entries').replaceChildren(...matches.map((entry) => {
    const card = element('article', '', 'entry');
    const edit = element('button', 'Edit', 'secondary');
    edit.addEventListener('click', () => {
      editing = entry.id;
      editor.elements.text.value = entry.text;
      editor.elements.source.value = entry.source;
      editor.elements.kind.value = entry.kind;
      updateEditor();
      location.hash = 'add';
    });
    const remove = element('button', 'Delete', 'secondary');
    remove.addEventListener('click', () => {
      if (!confirm('Delete this entry from your library?')) return;
      run(remove, async () => {
        await changeLibrary((data) => ({
          ...data,
          quotes: data.quotes.filter((quote) => quote.id !== entry.id),
          daily: data.daily?.quote.id === entry.id ? null : data.daily,
        }));
        showStatus('Entry deleted.');
      });
    });
    card.append(element('p', category(entry), 'category'), element('blockquote', entry.text),
      element('p', entry.source), edit, remove);
    return card;
  }));
}

function updateEditor() {
  const verse = editor.elements.kind.value === 'verse';
  get('source-label').firstChild.nodeValue = verse ? 'Bible reference and translation' : 'Person or source';
  editor.elements.source.placeholder = verse ? 'e.g. John 3:16 (KJV)' : 'e.g. Maya Angelou';
  editor.elements.source.required = verse;
  get('editor-title').textContent = editing ? 'Edit entry' : 'Add a quote';
}

function route() {
  const page = routes.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'today';
  if (page !== 'add') {
    editing = null;
    editor.reset();
    updateEditor();
  }
  for (const id of routes) {
    get(id).hidden = id !== page;
    const link = document.querySelector('nav a[href="#' + id + '"]');
    if (id === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  render();
}

async function run(button, action) {
  button.disabled = true;
  try { await action(); }
  catch (error) { showStatus(error.message); }
  finally { button.disabled = false; }
}

editor.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = new FormData(editor);
  const text = form.get('text').trim();
  const source = form.get('source').trim();
  const kind = form.get('kind');
  if (!text || (kind === 'verse' && !source)) {
    showStatus('Enter the text and, for a Bible verse, its reference.');
    return;
  }
  const previousId = editing;
  const entry = { id: previousId || crypto.randomUUID(), kind, text, source };
  run(event.submitter, async () => {
    await changeLibrary((data) => {
      if (previousId && !data.quotes.some((quote) => quote.id === previousId)) {
        throw new Error('This entry was removed on another device.');
      }
      return {
        ...data,
        quotes: previousId ? data.quotes.map((quote) => quote.id === previousId ? entry : quote) : [...data.quotes, entry],
      };
    });
    showStatus('Saved to your library.');
    location.hash = 'library';
  });
});

async function refreshSettings() {
  const subscription = registration && await registration.pushManager.getSubscription();
  const saved = Boolean(subscription && connected &&
    library.subscriptions.some((item) => item.endpoint === subscription.endpoint));
  get('enable').disabled = !(registration && publicKey && connected) || saved;
  get('disable').disabled = !subscription;
  get('test-link').hidden = !saved;
  if (saved) get('test-link').href = 'https://github.com/' + connection.repo + '/actions/workflows/morning.yml';
  get('push-status').textContent = saved ? 'Notifications are enabled on this phone.' :
    !registration ? 'Open this app in a browser that supports Web Push.' :
    !connected ? 'Connect your private GitHub library to enable notifications.' :
    !publicKey ? 'Add the public push key to the private repository first.' :
    'Enable notifications to register this phone.';
}

async function configure(config) {
  settings.elements.repo.value = config.repo;
  get('connection-status').textContent = 'Connected to ' + config.repo + '.';
  publicKey = null;
  try {
    const { data } = await load(config, 'push-public.json');
    if (/^[A-Za-z0-9_-]{87}$/.test(data.publicKey)) publicKey = data.publicKey;
  } catch {
    // The quote library can be used before push setup is finished.
  }
  await refreshSettings();
}

settings.addEventListener('submit', (event) => {
  event.preventDefault();
  const repo = settings.elements.repo.value.trim();
  const token = settings.elements.token.value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return showStatus('Enter a repository as username/repository.');
  if (!token.startsWith('github_pat_')) return showStatus('Use a fine-grained GitHub personal access token.');
  run(event.submitter, async () => {
    const config = { repo, token };
    const metadata = await github(config, '');
    if (!metadata.ok || (await metadata.json()).private !== true) {
      throw new Error('Choose a private repository and check the token’s access.');
    }
    const local = read(localKey, newLibrary());
    if (local.quotes.length) {
      library = await updateRemote(config, (data) => ({
        ...data,
        quotes: [...data.quotes, ...local.quotes.filter((quote) => !data.quotes.some((item) => item.id === quote.id))],
      }));
      write(localKey, newLibrary());
    } else library = validateLibrary((await load(config, 'quotes.json')).data);
    write(connectionKey, config);
    connection = config;
    connected = true;
    settings.elements.token.value = '';
    render();
    showStatus('Private library connected.');
    await configure(config);
  });
});

get('disconnect').addEventListener('click', () => {
  localStorage.removeItem(connectionKey);
  location.reload();
});

get('enable').addEventListener('click', async () => {
  const button = get('enable');
  button.disabled = true;
  try {
    const bytes = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='), (char) => char.charCodeAt(0));
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    await changeLibrary((data) => ({
      ...data, subscriptions: [...data.subscriptions.filter((item) => item.endpoint !== subscription.endpoint), subscription.toJSON()],
    }));
  } catch (error) { showStatus(error.message); }
  await refreshSettings();
});

get('disable').addEventListener('click', () => {
  run(get('disable'), async () => {
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      if (connected) await changeLibrary((data) => ({
        ...data, subscriptions: data.subscriptions.filter((item) => item.endpoint !== subscription.endpoint),
      }));
      await subscription.unsubscribe();
    }
  }).then(refreshSettings);
});

get('practice').addEventListener('click', () => { concealed = !concealed; render(); });
get('search').addEventListener('input', render);
get('filter').addEventListener('change', render);
editor.elements.kind.addEventListener('change', updateEditor);
addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator && 'PushManager' in window) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then((worker) => {
    registration = worker;
    return refreshSettings();
  }).catch(() => {});
}

async function sync() {
  if (!connection) return;
  const config = connection;
  try {
    const { data } = await load(config, 'quotes.json');
    if (connection !== config) return;
    library = validateLibrary(data);
    connected = true;
    render();
    await configure(config);
  } catch (error) {
    showStatus(error.message);
  }
}

if (connection) settings.elements.repo.value = connection.repo;
refreshSettings();
sync();
addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    render();
    sync();
  }
});
