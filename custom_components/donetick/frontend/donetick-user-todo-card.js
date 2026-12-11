// HA starts extra modules alongside its app bundle, which replaces both the
// custom-element registry and HTMLElement with its scoped-registry polyfill.
// Wait before defining classes so they use the final registry and base class.
await customElements.whenDefined('home-assistant');

const USER_SCOPE_ALL = 'all';
const USER_SCOPE_ANYONE = 'anyone';
const ASSIGNEE_ANYONE_OPTION = 'anyone';
const DATE_FILTER_ALL = 'all';
const COMPLETED_FILTER_ALL = 'all';
const LABEL_MATCH_ANY = 'any';
const LABEL_MATCH_ALL = 'all';

const HEX_COLOR_PATTERN = /^#[\da-f]{3}(?:[\da-f]{3})?$/i;
const ISO_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UNICODE_LETTER_PATTERN = /\p{L}/u;
const CSS_COLOR_TOKEN_PATTERN = /^[a-z]+(?:-[a-z]+)?$/;
const TRAILING_SLASH_PATTERN = /\/$/;
const NONBREAKING_SPACE_PATTERN = /\u00a0/g;
const TRAILING_HORIZONTAL_SPACE_PATTERN = /[ \t]+\n/g;
const MULTIPLE_BLANK_LINES_PATTERN = /\n{3,}/g;
const DONETICK_CREDIT_PATTERN = /^donetick:([1-9]\d*)$/;
const HA_CREDIT_PATTERN = /^ha:(.+)$/;

function compareTasks(a, b, sortBy, language) {
  const timestamp = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : Infinity;
  // Donetick priority 1 is P1 (most urgent) and 0 means none, so sort 1 to 4, then unprioritized.
  const rank = value => Number(value) > 0 ? Number(value) : Infinity;
  const primary = sortBy === 'priority' ? (rank(a.priority) - rank(b.priority) || 0)
    : sortBy === 'name' ? (a.name || '').localeCompare(b.name || '', language, {sensitivity:'base',numeric:true}) : 0;
  return primary || timestamp(a.next_due_date) - timestamp(b.next_due_date) || a.task_id - b.task_id;
}
export function upcomingDayLimit(value) {
  return value === undefined ? 7 : value === null || value === '' ? 0 : Number(value);
}
export function completedTasks(state, userId, now = new Date(), config = {}) {
  const owner = state?.attributes?.donetick_user_id ?? userId;
  const anyoneOnly = config.anyone_only === true || owner === USER_SCOPE_ANYONE;
  const days = Number(config.completed_days ?? 1);
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const displayFilter = config.completed_filter === 'matching' ? config.display_filters ?? config.display_filter : DATE_FILTER_ALL;
  const tasks = (state?.attributes?.completed_tasks || []).filter(task => {
    const completed = new Date(task.completed_at);
    return completed >= since && completed <= now && completed < tomorrow
      && (anyoneOnly ? task.assigned_to == null : owner === USER_SCOPE_ALL || task.completed_by === Number(owner));
  }).filter(taskLabelFilter(config))
    .filter(taskDateFilter(displayFilter, now, config.upcoming_days, config.include_overdue))
    .sort((a,b) => Date.parse(b.completed_at) - Date.parse(a.completed_at));
  const limit = Number(config.completed_limit ?? 0);
  return limit > 0 ? tasks.slice(0, limit) : tasks;
}
export function recurrenceText(task) {
  const fixed = {daily:'Daily', weekly:'Weekly', monthly:'Monthly', yearly:'Yearly',
    adaptive:'Adaptive', trigger:'Event-based', always:'Always available',
    days_of_the_week:'Selected weekdays', day_of_the_month:'Monthly schedule'};
  if (task.frequency_type !== 'interval') return Object.hasOwn(fixed, task.frequency_type) ? fixed[task.frequency_type] : '';
  const units = {hours:'hour', days:'day', weeks:'week', months:'month', years:'year'};
  const unit = Object.hasOwn(units, task.interval_type) ? units[task.interval_type] : null;
  const count = task.frequency;
  if (!unit || !Number.isInteger(count) || count < 1) return '';
  return `Every ${count} ${count === 1 ? unit : task.interval_type}`;
}
export function taskLabels(value) {
  const labels = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [];
  return [...new Set(labels.map(label => typeof label === 'string' ? label : label?.name)
    .filter(name => typeof name === 'string' && name.trim()).map(name => name.trim()))];
}
function matchesLabelSelection(names, selected, mode) {
  const hasLabel = label => names.includes(label);
  return mode === LABEL_MATCH_ALL ? selected.every(hasLabel) : selected.some(hasLabel);
}

function taskLabelFilter({labels = [], label_match = LABEL_MATCH_ANY,
  exclude_labels = [], exclude_label_match = LABEL_MATCH_ANY} = {}) {
  if (!labels.length && !exclude_labels.length) return () => true;
  return task => {
    const names = taskLabels(task.labels);
    return (!labels.length || matchesLabelSelection(names, labels, label_match))
      && (!exclude_labels.length || !matchesLabelSelection(names, exclude_labels, exclude_label_match));
  };
}

export function labelColors(value, name) {
  const label = Array.isArray(value) ? value.find(label => typeof label?.name === 'string' && label.name.trim() === name
    && typeof label.color === 'string' && HEX_COLOR_PATTERN.test(label.color)) : null;
  if (!label) return null;
  const hex = label.color.slice(1);
  const full = hex.length === 3 ? [...hex].map(char => char + char).join('') : hex;
  const [r, g, b] = [0, 2, 4].map(offset => parseInt(full.slice(offset, offset + 2), 16));
  // Match Donetick's choice of black or white text for label backgrounds.
  return {backgroundColor: label.color, color: r * 0.299 + g * 0.587 + b * 0.114 > 186 ? '#000000' : '#ffffff'};
}
export function dateFilters(config) {
  if (config.display_filters !== undefined) return config.display_filters;
  switch (config.display_filter) {
    case 'overdue': return ['overdue'];
    case 'today': return ['today'];
    case 'upcoming': return [...(config.include_overdue !== false ? ['overdue'] : []), 'today', 'future'];
    default: return [];
  }
}
function selectedUser(state, userId) {
  if (userId === USER_SCOPE_ANYONE) return USER_SCOPE_ANYONE;
  return state?.attributes.donetick_user_id ?? userId ?? USER_SCOPE_ALL;
}
function taskDateFilter(displayFilter = DATE_FILTER_ALL, now, upcomingDays, includeOverdue = false) {
  if (displayFilter === DATE_FILTER_ALL) return () => true;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const limit = upcomingDayLimit(upcomingDays);
  const upcomingEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + limit + 1);
  return task => {
    if (Array.isArray(displayFilter)) {
      if (!displayFilter.length) return true;
      if (!task.next_due_date) return displayFilter.includes('undated');
      const value = task.next_due_date;
      const due = new Date(ISO_DATE_ONLY_PATTERN.test(value) ? `${value}T00:00:00` : value);
      return (displayFilter.includes('overdue') && isOverdue(value, now))
        || (displayFilter.includes('today') && due >= today && due < tomorrow)
        || (displayFilter.includes('future') && due >= tomorrow && (limit === 0 || due < upcomingEnd));
    }
    if (displayFilter === 'overdue') return isOverdue(task.next_due_date, now);
    if (!task.next_due_date) return false;
    const value = task.next_due_date;
    const due = new Date(ISO_DATE_ONLY_PATTERN.test(value) ? `${value}T00:00:00` : value);
    if (displayFilter === 'today') return due >= today && due < tomorrow;
    if (displayFilter !== 'upcoming' || isNaN(due)) return false;
    if (isOverdue(value, now)) return includeOverdue;
    return due >= today && (limit === 0 || due < upcomingEnd);
  };
}

export function userTasks(state, userId, displayFilter = DATE_FILTER_ALL, now = new Date(), upcomingDays = 7, sortBy = 'due_date', language, includeOverdue = false, labels = [], labelMatch = LABEL_MATCH_ANY, includeAnyone = false, anyoneOnly = false, options = {}) {
  if (typeof labels === 'boolean') { includeAnyone = labels; labels = []; }
  userId = selectedUser(state, userId);
  const tasks = [...(state?.attributes?.tasks || []), ...((userId !== USER_SCOPE_ALL && (includeAnyone || anyoneOnly)) ? state?.attributes?.anyone_tasks || [] : [])];
  return tasks.filter(task => anyoneOnly || userId === USER_SCOPE_ANYONE ? task.assigned_to == null
    : userId === USER_SCOPE_ALL || task.assigned_to === Number(userId) || (includeAnyone && task.assigned_to == null))
    .filter(taskLabelFilter({...options, labels, label_match:labelMatch}))
    .filter(taskDateFilter(displayFilter, now, upcomingDays, includeOverdue))
    .sort((a, b) => compareTasks(a, b, sortBy, language));
}
export function dueText(value, language, now = new Date(), timeFormat, display = 'date') {
  const dateOnly = typeof value === 'string' && ISO_DATE_ONLY_PATTERN.test(value);
  const date = value ? new Date(dateOnly ? `${value}T12:00:00` : value) : null;
  if (!date || isNaN(date)) return 'No due date';
  const day = value => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  const days = Math.round((day(date) - day(now)) / 86400000);
  let label = days < 0 ? `Overdue · ${-days} day${days === -1 ? '' : 's'}` : days === 0 ? 'Today' : days === 1 ? 'Tomorrow'
    : date.toLocaleDateString(language, {weekday: 'short', month: 'short', day: 'numeric'});
  if (display !== 'date') {
    const relative = new Intl.RelativeTimeFormat(language, {numeric:'auto'});
    let oriented;
    if (days === 0 && hasDueTime(value)) {
      const hours = Math.round((date - now) / 3600000);
      const minutes = Math.round((date - now) / 60000);
      oriented = relative.format(hours || minutes === 0 ? hours : minutes, hours || minutes === 0 ? 'hour' : 'minute');
    } else oriented = relative.format(days === 7 ? 1 : days === -7 ? -1 : days, Math.abs(days) === 7 ? 'week' : 'day');
    oriented = oriented.charAt(0).toLocaleUpperCase(language) + oriented.slice(1);
    if (display === 'relative') return oriented;
    label = `${oriented} · ${date.toLocaleDateString(language, {weekday:'short',month:'short',day:'numeric'})}`;
  }
  if (!hasDueTime(value)) return label;
  const time = date.toLocaleTimeString(language, {hour:'2-digit', minute:'2-digit', hour12:timeFormat === '12' ? true : timeFormat === '24' ? false : undefined});
  return `${label} · ${time}`;
}
export function hasDueTime(value) {
  if (!value || ISO_DATE_ONLY_PATTERN.test(value)) return false;
  const date = new Date(value);
  // Donetick date-only deadlines can arrive as a local end-of-day timestamp.
  return !isNaN(date) && !(date.getHours() === 23 && date.getMinutes() === 59);
}
export function isOverdue(value, now = new Date()) {
  if (!value) return false;
  const dateOnly = ISO_DATE_ONLY_PATTERN.test(value);
  const due = new Date(dateOnly ? `${value}T00:00:00` : value);
  const cutoff = dateOnly ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : now;
  return !isNaN(due) && due < cutoff;
}
export function emptyMessage(config, userName) {
  const filters = dateFilters(config);
  let filter = config.display_filters !== undefined
    ? filters.length ? filters.map(value=>({overdue:'Overdue',today:'Today',future:'Future',undated:'Without a due date'}[value])).join(', ') : 'All tasks'
    : {[DATE_FILTER_ALL]:'All tasks',overdue:'Overdue',today:'Today',upcoming:'Upcoming'}[config.display_filter || DATE_FILTER_ALL];
  if ((config.display_filter === 'upcoming' && config.display_filters === undefined) || filters.includes('future')) {
    const days = upcomingDayLimit(config.upcoming_days);
    filter += days === 0 ? ' (no day limit)' : ` (${days} day${days === 1 ? '' : 's'} ahead)`;
  }
  const scope = config.anyone_only || config.user_id === USER_SCOPE_ANYONE ? 'No tasks assigned to Anyone'
    : config.user_id === USER_SCOPE_ALL ? 'No tasks for all users' : `No tasks for ${userName}${config.include_anyone ? ' or Anyone' : ''}`;
  const labelText = (title, names, mode) => names?.length
    ? ` · ${title}: ${names.join(mode === LABEL_MATCH_ALL ? ' AND ' : ', ')}` : '';
  return `${scope} · Filter: ${filter}${labelText('Labels', config.labels, config.label_match)}${labelText('Excluded labels', config.exclude_labels, config.exclude_label_match)}`;
}
export function actionData(state, task) {
  const data = {task_id: task.task_id, config_entry_id: state.attributes.config_entry_id};
  return data;
}
// The current assignee stays listed even if they have since been deactivated,
// so the picker shows who has the task instead of falling back to Anyone.
export function assignableMembers(state, task, allowAnyAssignee = false) {
  return (state?.attributes.circle_members || []).filter(member => (member.is_active !== false || member.user_id === task.assigned_to) && (allowAnyAssignee === true || !task.assignee_ids?.length || task.assignee_ids.includes(member.user_id)));
}
// Only the task's own people: Donetick refuses to credit anyone else ("User is not
// assigned to chore"). It would also take a circle admin or manager on a public chore,
// but the entity exposes no roles, so they are not offered. A task with nobody assigned
// offers the active circle, which Donetick accepts on a public unassigned chore. Not
// assignableMembers: that drops an inactive assignee, whom the plain control credits
// anyway. The assignee comes first, being the likeliest answer, unless this device last
// credited someone else: on a shared tablet that is the likeliest next person.
export function performerChoices(state, task, lastChosen) {
  const own = [task.assigned_to, ...(task.assignee_ids || [])].filter(id => id != null);
  const members = (state?.attributes.circle_members || [])
    .filter(member => (member.is_active !== false || member.user_id === task.assigned_to)
      && (!own.length || own.includes(member.user_id)));
  const rank = member => member.user_id === lastChosen ? -1 : member.user_id === task.assigned_to ? 0 : 1;
  return members.map((member, index) => ({member, index})).sort((a, b) =>
    rank(a.member) - rank(b.member) || a.index - b.index).map(entry => entry.member);
}
// A second character is added only when another member's name starts with the same
// letter, so a row of circles stays narrow. Names sharing two characters keep the
// same initials; the control's title and aria-label carry the full name.
export function memberInitials(member, members = [], language) {
  const nameOf = entry => String(entry?.display_name || entry?.username || (entry?.user_id ? `User ${entry.user_id}` : '')).trim();
  const letters = Array.from(nameOf(member));
  if (!letters.length) return '';
  const initial = letters[0].toLocaleUpperCase(language);
  const shared = members.some(other => other?.user_id !== member?.user_id
    && Array.from(nameOf(other))[0]?.toLocaleUpperCase(language) === initial);
  // The next letter, not the next character: a space or a dot would be invisible
  // in the circle and the disambiguation would be lost.
  const next = shared ? letters.slice(1).find(letter => UNICODE_LETTER_PATTERN.test(letter)) : undefined;
  return next ? `${initial}${next.toLocaleLowerCase(language)}` : initial;
}
export function localDateTime(value) {
  const date = value ? new Date(value) : new Date();
  if (isNaN(date)) return '';
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
const profilePhotoCaches = new WeakMap();
const PROFILE_PHOTO_CACHE_SIZE = 32;
const PROFILE_PHOTO_CACHE_BYTES = 16 * 1024 * 1024;
const PROFILE_PHOTO_TTL = 5 * 60 * 1000;
const PROFILE_PHOTO_RETRY_DELAY = 10 * 1000;

function cachedProfilePhoto(hass, entryId, member) {
  const connection = hass.connection ?? hass;
  let cache = profilePhotoCaches.get(connection);
  if (!cache) profilePhotoCaches.set(connection, cache = new Map());

  const key = JSON.stringify([hass.user?.id, entryId, member.user_id, member.image]);
  const saved = cache.get(key);
  cache.delete(key);
  if (saved && Date.now() < saved.expires) {
    cache.set(key, saved);
    return saved.source;
  }

  const photo = {expires:Infinity, size:0};
  photo.source = profilePhotoSource(hass, entryId, member).catch(() => undefined).then(source => {
    photo.expires = Date.now() + (source ? PROFILE_PHOTO_TTL : PROFILE_PHOTO_RETRY_DELAY);
    photo.size = source?.length ?? 0;
    let size = [...cache.values()].reduce((total, item) => total + item.size, 0);
    for (const [cachedKey, cachedPhoto] of cache) {
      if (size <= PROFILE_PHOTO_CACHE_BYTES) break;
      cache.delete(cachedKey);
      size -= cachedPhoto.size;
    }
    return source;
  });
  cache.set(key, photo);
  if (cache.size > PROFILE_PHOTO_CACHE_SIZE) cache.delete(cache.keys().next().value);
  return photo.source;
}

async function profilePhotoSource(hass, entryId, member) {
  const image = member?.image;
  if (typeof image !== 'string' || !image) return;
  if (/^https?:\/\//i.test(image)) return image;
  if (!entryId || !hass.fetchWithAuth || !/(?:^|\/)profiles\//.test(image)) return;

  const path = `/api/donetick/profile-photo/${encodeURIComponent(entryId)}/${member.user_id}`;
  const response = await hass.fetchWithAuth(`${path}?image=${encodeURIComponent(image)}`);
  if (!response.ok) return;
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function descriptionText(value) {
  return descriptionContent(value).text;
}
function descriptionContent(value, donetickUrl) {
  const images = [];
  if (typeof value !== 'string' || !value.trim()) return {text: '', images};
  // Keep the supplied markup inert. Render text and build validated links separately.
  const template = document.createElement('template'); template.innerHTML = value;
  const omitted = new Set(['SCRIPT','STYLE','NOSCRIPT','IFRAME','OBJECT','EMBED','SVG','MATH','HEAD','TEMPLATE']);
  const blocks = new Set(['P','DIV','SECTION','ARTICLE','BLOCKQUOTE','PRE','H1','H2','H3','H4','H5','H6']);
  const baseUrl = donetickUrl ? `${donetickUrl.replace(TRAILING_SLASH_PATTERN, '')}/` : undefined;
  const text = node => {
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toUpperCase();
    if (omitted.has(tag)) return '';
    if (tag === 'IMG') {
      const source = node.getAttribute('src')?.trim();
      if (source) {
        try {
          const url = new URL(source, baseUrl);
          if (url.protocol === 'https:' || url.protocol === 'http:') {
            images.push({href: url.href, label: node.getAttribute('alt')?.trim() || 'Open image'});
          }
        } catch {
          // The image source is missing a usable URL.
        }
      }
      return '';
    }
    if (tag === 'BR') return '\n';
    const content = [...node.childNodes].map(text).join('');
    if (tag === 'LI') return `- ${content.trim()}\n`;
    if (blocks.has(tag) || ['UL','OL','TR'].includes(tag)) return `\n${content}\n`;
    if (['TD','TH'].includes(tag)) return `${content}\t`;
    return content;
  };
  const content = [...template.content.childNodes].map(text).join('').replace(NONBREAKING_SPACE_PATTERN,' ')
    .replace(TRAILING_HORIZONTAL_SPACE_PATTERN,'\n').replace(MULTIPLE_BLANK_LINES_PATTERN,'\n\n').trim();
  return {text: content, images};
}
// HA replaces its hass object for unrelated entity updates too. Only the selected
// list and presentation settings affect this card's DOM.
function samePresentation(previous, next) {
  return previous.locale === next.locale && previous.themes === next.themes
    && previous.config === next.config && previous.localize === next.localize;
}
function sameOccurrence(a, b) {
  return a?.task_id === b?.task_id && (a?.next_due_date ?? null) === (b?.next_due_date ?? null);
}
function isOneTimeTask(task) {
  return task.is_recurring === false || ['once','no_repeat'].includes(task.frequency_type);
}
class DonetickUserTodoCard extends HTMLElement {
  static getConfigElement() { return document.createElement('donetick-user-todo-editor'); }
  static getStubConfig(hass) {
    const entity = Object.keys(hass.states).find(id => id.startsWith('todo.') && hass.states[id].attributes.circle_members);
    return {entity, user_id: hass.states[entity]?.attributes.donetick_user_id ?? hass.states[entity]?.attributes.circle_members?.[0]?.user_id};
  }
  constructor() {
    super(); this.attachShadow({mode: 'open'}); this._pending = new Map(); this._completed = new Map(); this._awaitingCompletions = new Map();
    this._actionErrors = new Map();
    this._outside = event => {
      const path = event.composedPath();
      if (this._panel && !path.includes(this) && !path.some(node => node.localName === 'ha-dialog-date-picker') && !this._pending.has(this._panel.taskId)) this.closePanel();
    };
  }
  connectedCallback() { document.addEventListener('pointerdown', this._outside); this.ensureForm(); }
  async ensureForm() {
    if (customElements.get('ha-form') || this._loadingForm) return;
    this._loadingForm = true;
    try {
      const helpers = await window.loadCardHelpers();
      const card = await helpers.createCardElement({type:'entities',entities:[]});
      await card.constructor.getConfigElement();
      this.render();
    } catch { /* Native inputs remain available if HA controls cannot be loaded. */ }
    finally { this._loadingForm = false; }
  }
  disconnectedCallback() { document.removeEventListener('pointerdown', this._outside); }
  setConfig(config) {
    const signature = JSON.stringify(config);
    if (signature === this._configInputSignature) return;
    const legacyAnyoneOnly = config.anyone_only === true;
    const normalizedConfig = {...config};
    delete normalizedConfig.anyone_only;
    if (!config.entity?.startsWith('todo.')) throw new Error('Choose a Donetick todo list');
    if (config.task_view && !['both','pending','completed'].includes(config.task_view)) throw new Error('Choose a valid task view');
    if (config.completed_filter !== undefined && ![COMPLETED_FILTER_ALL,'matching'].includes(config.completed_filter)) throw new Error('Choose a valid completed task filter');
    for (const [key, min, max] of [['completed_days',1,7],['completed_limit',0,500]]) {
      if (config[key] != null && (config[key] === '' || typeof config[key] === 'boolean' || !Number.isInteger(Number(config[key])) || Number(config[key]) < min || Number(config[key]) > max)) throw new Error(`${key === 'completed_days' ? 'Completed history days' : 'Completed task limit'} must be a whole number from ${min} to ${max}`);
    }
    if (config.user_id !== undefined && ![USER_SCOPE_ALL,USER_SCOPE_ANYONE].includes(config.user_id) && (!Number.isInteger(Number(config.user_id)) || Number(config.user_id) < 1)) throw new Error('Choose a Donetick user');
    if (config.display_filter && ![DATE_FILTER_ALL,'overdue','today','upcoming'].includes(config.display_filter)) throw new Error('Choose a valid display filter');
    if (config.display_filters !== undefined && (!Array.isArray(config.display_filters) || config.display_filters.some(filter=>!['overdue','today','future','undated'].includes(filter)))) throw new Error('Choose valid task date groups');
    for (const names of [config.labels, config.exclude_labels]) {
      if (names !== undefined && (!Array.isArray(names) || names.some(label => typeof label !== 'string' || !label.trim()))) throw new Error('Labels must be a list of label names');
    }
    for (const mode of [config.label_match, config.exclude_label_match]) {
      if (mode !== undefined && ![LABEL_MATCH_ANY,LABEL_MATCH_ALL].includes(mode)) throw new Error('Choose any or all for label matching');
    }
    if (config.sort_by && !['due_date','priority','name'].includes(config.sort_by)) throw new Error('Choose a valid sort order');
    if (config.due_display && !['date','relative','both'].includes(config.due_display)) throw new Error('Choose a valid due date display');
    if (config.row_spacing !== undefined && !['auto','compact','comfortable'].includes(config.row_spacing)) throw new Error('Choose valid task spacing');
    if (config.optimistic_completion !== undefined && typeof config.optimistic_completion !== 'boolean') throw new Error('Optimistic completion must be true or false');
    if (config.completion_strikethrough !== undefined && typeof config.completion_strikethrough !== 'boolean') throw new Error('Completion strikethrough must be true or false');
    if (config.credit_completion !== undefined && !['assignee','choose'].includes(config.credit_completion)
      && !DONETICK_CREDIT_PATTERN.test(config.credit_completion)
      && !HA_CREDIT_PATTERN.test(config.credit_completion)) throw new Error('Choose a valid completion credit');
    if (config.complete_as_picker !== undefined && !['chips','dropdown'].includes(config.complete_as_picker)) throw new Error('Choose a valid Complete as picker');
    if (config.complete_control !== undefined && !['checkbox','initials','button'].includes(config.complete_control)) throw new Error('Choose a valid completion control');
    if (config.upcoming_days !== undefined && (!Number.isInteger(Number(config.upcoming_days)) || Number(config.upcoming_days) < 0 || Number(config.upcoming_days) > 365)) throw new Error('Days ahead must be a whole number from 0 to 365');
    this._config = {task_view:'both', completed_days:1, completed_filter:COMPLETED_FILTER_ALL, completed_limit:0, row_spacing:'auto', display_filter:DATE_FILTER_ALL, sort_by:'due_date', button_style: 'text', button_size: 'compact', button_shape: 'rounded',
      button_content: 'icon', optimistic_completion:false, completion_strikethrough:true, use_profile_picture:true, profile_picture_only:false, complete_control: 'checkbox', credit_completion: 'assignee', complete_as_picker: 'chips', include_overdue:true, include_anyone:false, due_display:'date', show_labels:false, show_points:false, show_recurrence:false, use_label_colors:false, show_assignee:true, show_complete:true, show_complete_as:false, show_postpone:true, show_due_date:true, show_reassign:true, allow_any_assignee:false, ...normalizedConfig, completed_days:config.completed_days ?? 1, completed_limit:config.completed_limit ?? 0, labels:taskLabels(config.labels), exclude_labels:taskLabels(config.exclude_labels), user_id: legacyAnyoneOnly ? USER_SCOPE_ANYONE : config.user_id === undefined || [USER_SCOPE_ALL,USER_SCOPE_ANYONE].includes(config.user_id) ? (config.user_id ?? USER_SCOPE_ALL) : Number(config.user_id), upcoming_days:upcomingDayLimit(config.upcoming_days)};
    if (this._panel && this._panel.kind !== 'details' && !(this._panel.kind === 'performer' ? this.offersCompleteAs()
      : this._config[{skip:'show_postpone',date:'show_due_date',assign:'show_reassign'}[this._panel.kind]])) this._panel = null;
    this._configInputSignature = signature;
    this.render();
  }
  set hass(hass) {
    const previous = this._hass;
    const minute = Math.floor(Date.now() / 60000);
    const unchanged = previous && previous !== hass && this._lastHassMinute === minute
      && previous.states[this._config?.entity] === hass.states[this._config?.entity]
      && samePresentation(previous, hass);
    this._hass = hass; this._lastHassMinute = minute;
    if (!unchanged) this.render();
  }
  getCardSize() {
    const state = this._hass?.states[this._config?.entity];
    return 2 + (this._config?.task_view === 'completed' ? 0 : this.filteredTasks(state).length)
      + (this._config?.task_view === 'pending' ? 0 : completedTasks(state, this._config?.user_id, new Date(), this._config).length);
  }
  syncActionContext() {
    const scope = JSON.stringify([this._config?.entity, this._hass?.states[this._config?.entity]?.attributes.config_entry_id]);
    if (this._actionContext?.scope === scope) return;
    this._actionContext = {scope};
    this._pending.clear(); this._completed.clear(); this._awaitingCompletions.clear(); this._actionErrors.clear();
    this._panel = null; this.clearError();
  }
  reconcileCompletions(state) {
    if (!state || ['unavailable', 'unknown'].includes(state.state)) return;
    const tasks = [...(state.attributes.tasks || []), ...(state.attributes.anyone_tasks || [])];
    for (const [id, completed] of this._awaitingCompletions) {
      // Compare occurrences, not just task IDs: recurring tasks keep their ID.
      const recorded = (state.attributes.completed_tasks || []).some(task => task.task_id === id && !completed.historyUids.has(task.uid));
      if ((recorded && !isOneTimeTask(completed)) || !tasks.some(task => sameOccurrence(task, completed))) this._awaitingCompletions.delete(id);
    }
  }
  filteredTasks(state, includeAccepted = false) {
    return userTasks(state, this._config?.user_id, this._config?.display_filters ?? this._config?.display_filter, new Date(), this._config?.upcoming_days, this._config?.sort_by, this._hass?.locale?.language, this._config?.include_overdue, this._config?.labels, this._config?.label_match, this._config?.include_anyone, this._config?.anyone_only, this._config)
      .filter(task => includeAccepted || (!sameOccurrence(this._awaitingCompletions.get(task.task_id), task)
        && !(this._config.optimistic_completion && isOneTimeTask(task) && sameOccurrence(this._completed.get(task.task_id), task))));
  }
  // The Complete as panel has two ways in: its own row action, and the completion
  // control itself when credit_completion asks who did the work.
  offersCompleteAs() {
    return !!this._config.show_complete_as || (!!this._config.show_complete && this._config.credit_completion === 'choose');
  }
  // Remembered per browser and Donetick account, never across them: user ids belong to
  // one Donetick server. It only orders the offer; every completion still asks.
  // Without an account to file it under, nothing is remembered.
  performerKey() {
    const entry = this._hass?.states[this._config?.entity]?.attributes.config_entry_id;
    return entry ? `donetick-user-todo-card:last-performer:${entry}` : null;
  }
  lastPerformer() {
    const key = this.performerKey(); if (!key) return undefined;
    try { const value = Number(globalThis.localStorage?.getItem(key)); return Number.isInteger(value) && value > 0 ? value : undefined; }
    catch { return undefined; }
  }
  rememberPerformer(userId) {
    const key = this.performerKey(); if (!key) return;
    try { globalThis.localStorage?.setItem(key, String(userId)); } catch { /* Storage may be blocked; the order just stays the default. */ }
  }
  completeAction(task) {
    // No circle member to offer (the integration fetches the list once at setup and
    // leaves it empty when that fails) must not make the task uncompletable.
    const choices = performerChoices(this._hass.states[this._config.entity], task);
    if (this._config.credit_completion === 'choose' && choices.length) this.togglePanel(task, 'performer', 'control');
    else {
      const donetickCredit = DONETICK_CREDIT_PATTERN.exec(this._config.credit_completion);
      const haCredit = HA_CREDIT_PATTERN.exec(this._config.credit_completion);
      if (donetickCredit) this.act(task, true, undefined, undefined, Number(donetickCredit[1]));
      else if (haCredit) this.act(task, true, undefined, undefined, undefined, haCredit[1]);
      else this.act(task, true);
    }
  }
  async act(task, complete, dueDate, assignedTo, completedBy, completedByHaUser) {
    this.syncActionContext();
    if (this._pending.has(task.task_id) || this._completed.has(task.task_id)
      || sameOccurrence(this._awaitingCompletions.get(task.task_id), task)) return;
    const context = this._actionContext;
    const panel = this._panel;
    task = {...task};
    const state = this._hass.states[this._config.entity];
    if (!state || ['unavailable','unknown'].includes(state.state)) { this.render(); return; }
    const historyUids = new Set((state.attributes.completed_tasks || []).filter(item => item.task_id === task.task_id).map(item => item.uid));
    // Keep a snapshot for rollback. One-time rows disappear immediately; recurring
    // rows retain completion feedback through slow requests and state updates.
    if (complete && this._config.optimistic_completion) this._completed.set(task.task_id, task);
    this._pending.set(task.task_id, complete); this.clearError(task.task_id); this.render();
    try {
      const data = actionData(state, task);
      if (dueDate) data.due_date = dueDate;
      if (assignedTo !== undefined) data.assigned_to = assignedTo;
      if (completedBy !== undefined) data.completed_by = completedBy;
      if (completedByHaUser !== undefined) data.completed_by_ha_user = completedByHaUser;
      if (complete && task.next_due_date) data.expected_due_date = task.next_due_date;
      await this._hass.callService('donetick', dueDate || assignedTo !== undefined ? 'update_task' : complete ? 'complete_assigned_task' : 'postpone_task', data);
      if (context !== this._actionContext) return;
      // Only a completion Donetick accepted moves its person to the front.
      if (completedBy !== undefined && this._config.credit_completion === 'choose') this.rememberPerformer(completedBy);
      // Only this task's panel: a slow call must not close one opened meanwhile for
      // another row.
      if (this._panel === panel && panel?.taskId === task.task_id) this._panel = null;
      if (complete) {
        // The service response and HA state event can arrive in either order.
        // Retain acceptance beyond the animation so stale state cannot undo it.
        this._awaitingCompletions.set(task.task_id, {...task, historyUids});
        if (isOneTimeTask(task)) {
          this._completed.delete(task.task_id);
          return;
        }
        this._completed.set(task.task_id, task);
        setTimeout(() => {
          if (context !== this._actionContext || this._completed.get(task.task_id) !== task) return;
          this._completed.delete(task.task_id); this.render();
        }, 1000);
      }
    } catch (err) {
      if (context !== this._actionContext) return;
      if (complete) this._completed.delete(task.task_id);
      this._actionErrors.set(task.task_id, {task, message:err.message || String(err)});
    }
    finally { if (context === this._actionContext) { this._pending.delete(task.task_id); this.render(); } }
  }
  clearError(taskId) { this._error = ''; this._errorTask = null; if (taskId !== undefined) this._actionErrors.delete(taskId); }
  // Only the panel of the task the message is about can show it.
  errorIsInPanel(task = this._errorTask) {
    const state = this._hass?.states[this._config?.entity];
    return !!task && !!state && !['unavailable','unknown'].includes(state.state)
      && this._panel?.taskId === task.task_id && this._panel.kind !== 'details'
      && this.filteredTasks(state, true).some(item => item.task_id === task.task_id);
  }
  closePanel() {
    const taskId = this._panel?.taskId;
    const kind = this._panel?.kind;
    const opener = this._panel?.opener;
    this._panel = null; this.clearError(taskId); this.render();
    // Complete as has two ways in; focus goes back to the one that opened it.
    this.shadowRoot.querySelector(`[data-action="${kind}"][data-task-id="${taskId}"]${opener ? `[data-opener="${opener}"]` : ''}`)?.focus();
  }
  togglePanel(task, kind, opener) {
    if (this._panel?.taskId === task.task_id && this._panel.kind === kind) { this.closePanel(); return; }
    const value = localDateTime(task.next_due_date);
    const choices = performerChoices(this._hass.states[this._config.entity], task, this.lastPerformer());
    // The dropdown starts on the first person offered; it still books only on confirm.
    this._panel = {taskId: task.task_id, kind, date: value.slice(0, 10), time: task.next_due_date ? value.slice(11) : '09:00:00', showTime:false, assignedTo:task.assigned_to ?? null,
      performer: choices[0]?.user_id ?? null, opener};
    this.clearError(task.task_id);
    this.render();
    // Chips book on activation, so none of them takes the focus: a second Enter must not
    // complete the task for whoever happens to come first.
    if (kind === 'performer' && this._config.complete_as_picker !== 'dropdown') { this.shadowRoot.querySelector('.action-panel')?.focus(); return; }
    this.shadowRoot.querySelector('.action-panel input, .action-panel select, .action-panel ha-form, .action-panel button')?.focus();
  }
  render() {
    if (!this._config || !this._hass) return;
    this.syncActionContext();
    const state = this._hass.states[this._config.entity];
    this.reconcileCompletions(state);
    const userId = selectedUser(state, this._config.user_id);
    const member = state?.attributes.circle_members?.find(m => m.user_id === userId);
    const focusedField = this.shadowRoot.activeElement?.dataset.field;
    this.shadowRoot.activeElement?.blur();
    if (!this._card) this.shadowRoot.innerHTML = `<style>
      ha-card { padding: 12px; } h2 { margin: 0 0 8px; font-size: 20px; font-weight: 500; }
      .row { position:relative; display: flex; align-items: center; gap: 8px; padding: 2px 0; }
      .row.has-labels { padding:8px 0; }
      ha-card[data-spacing="compact"] .row { padding:2px 0; }
      ha-card[data-spacing="comfortable"] .row { padding:8px 0; }
      ha-card[data-labels="true"] { margin-block:4px; }
      .completed .name { color:var(--secondary-text-color); }
      .completed:not(.no-strikethrough) .name { text-decoration:line-through; }
      .history-heading { font-size:14px; font-weight:500; color:var(--secondary-text-color); margin:16px 0 6px; border-top:1px solid var(--divider-color); padding-top:12px; }
      .history-check { color:var(--success-color, #43a047); width:44px; flex-shrink:0; }
      .history-row { padding:6px 0; }
      .actions { display:flex; align-items:center; gap:4px; flex-shrink:0; }
      .task { flex: 1; min-width: 0; } .name { overflow-wrap: anywhere; } .due { color: var(--secondary-text-color); font-size: 12px; margin-top: 2px; }
      .due.overdue { color:var(--warning-color); }
      .due { display:flex; align-items:center; gap:4px; }
      .task-points { display:inline-flex; align-items:center; gap:3px; flex-shrink:0; padding:0 5px; border-radius:10px; background:var(--secondary-background-color); color:var(--secondary-text-color); font-size:11px; line-height:18px; }
      .task-points ha-icon { --mdc-icon-size:12px; }
      .task-recurrence { display:flex; align-items:center; gap:4px; color:var(--secondary-text-color); font-size:12px; line-height:16px; }
      .task-recurrence ha-icon { --mdc-icon-size:14px; flex-shrink:0; }
      .due .recurring, .due .due-clock { --mdc-icon-size:14px; flex-shrink:0; }
      .due .assignee { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      ha-card button.task, ha-card div.task { display:flex; flex-direction:column; align-items:flex-start; justify-content:center; gap:2px; border:0; border-radius:0; padding:0; min-width:0; min-height:44px; text-align:left; background:transparent; color:var(--primary-text-color); font:inherit; }
      .task .name { display:flex; flex-wrap:wrap; align-items:center; gap:4px; line-height:20px; } .task .due { margin-top:0; line-height:16px; }
      .task-labels { display:flex; flex-wrap:wrap; gap:4px; max-width:100%; margin-top:2px; }
      .task-label { max-width:100%; box-sizing:border-box; padding:1px 6px; border-radius:10px; background:var(--secondary-background-color); color:var(--secondary-text-color); font-size:11px; line-height:16px; overflow-wrap:anywhere; text-align:start; }
      .description-indicator { --mdc-icon-size:16px; flex-shrink:0; color:var(--secondary-text-color); }
      .description { white-space:pre-wrap; overflow-wrap:anywhere; font-size:14px; color:var(--secondary-text-color); margin:2px 0 8px; }
      .description a { display:block; width:fit-content; color:var(--link-text-color,var(--primary-color)); }
      button { cursor: pointer; border: 1px solid var(--divider-color); border-radius: 8px; padding: 9px 11px; background: var(--card-background-color); color: var(--primary-color); font: inherit; font-size: 13px; }
      button:disabled, input:disabled { opacity: .5; cursor: default; }
      .complete-checkbox { width:44px; height:44px; display:flex; align-items:center; justify-content:center; flex-shrink:0; cursor:pointer; }
      /* Matches .complete-checkbox and .history-check at 44px so pending and completed rows line up. */
      ha-card button.complete-initials { width:44px; height:44px; min-width:44px; min-height:44px; display:flex; align-items:center; justify-content:center; flex-shrink:0; border:0; border-radius:0; padding:0; background:transparent; color:var(--primary-color); font:inherit; }
      .profile-photo { display:inline-block; flex-shrink:0; width:20px; height:20px; border-radius:50%; object-fit:cover; vertical-align:middle; }
      .complete-initials .profile-photo { width:100%; height:100%; }
      .due .profile-photo { width:16px; height:16px; margin-inline-end:4px; }
      [data-profile-picture-only] .profile-identity:has(> .profile-photo) > .profile-name {
        position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap;
      }
      [data-profile-picture-only] .due .profile-photo { margin-inline-end:0; }
      [data-profile-picture-only] .panel-members button:has(> .profile-photo) { justify-content:center; }
      .member-preview:empty { display:none; }
      .complete-initials span { box-sizing:border-box; width:24px; height:24px; display:grid; place-items:center; border:2px solid currentColor; border-radius:50%; font-size:11px; font-weight:600; line-height:1; }
      input[type="checkbox"] { width:18px; height:18px; margin:0; accent-color:var(--primary-color); cursor:pointer; } button:focus-visible { outline: 2px solid var(--primary-color); }
      button { display:inline-flex; justify-content:center; align-items:center; gap:6px; box-sizing:border-box; min-width:44px; min-height:44px; } ha-icon { --mdc-icon-size:20px; display:inline-flex; align-items:center; justify-content:center; width:var(--mdc-icon-size); height:var(--mdc-icon-size); line-height:0; vertical-align:middle; }
      [data-style="text"] button { border-color:transparent; background:transparent; }
      [data-style="filled"] button { color:var(--text-primary-color); background:var(--primary-color); border-color:transparent; }
      [data-size="compact"] button { padding:5px 8px; font-size:12px; } [data-size="normal"] button { min-width:48px; min-height:48px; } [data-size="large"] button { min-width:52px; min-height:52px; padding:12px 16px; font-size:15px; }
      [data-shape="pill"] button { border-radius:24px; } [data-shape="square"] button { border-radius:0; }
      .error { color: var(--error-color); } .empty { color: var(--secondary-text-color); }
      .action-panel { display:flex; flex-wrap:wrap; align-items:center; gap:4px; margin:2px 0 6px; }
      .action-panel ha-form { flex:1; min-width:180px; --ha-space-6:8px; --time-input-flex:1; --ha-input-padding-bottom:0; --ha-input-required-marker:""; }
      .action-panel.date-panel { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; }
      .date-panel ha-form { min-width:0; }
      .date-panel .error { grid-column:1 / -1; }
      .panel-actions { display:flex; align-items:center; gap:4px; flex-shrink:0; margin-inline-start:auto; }
      .action-panel input, .action-panel select { flex:1; min-width:125px; width:0; box-sizing:border-box; height:44px; padding:8px; color-scheme:var(--ha-color-scheme,light); background:var(--secondary-background-color); color:var(--primary-text-color); border:0; border-bottom:1px solid var(--secondary-text-color); border-radius:4px 4px 0 0; font:inherit; font-size:14px; }
      .action-panel select option { background:var(--secondary-background-color); color:var(--primary-text-color); }
      .action-panel select option:hover, .action-panel select option:checked { background:Highlight; color:HighlightText; }
      .member-select { position:relative; display:flex; align-items:center; flex:1; min-width:125px; gap:4px; }
      @media not all and (forced-colors:active) {
        [data-profile-picture-only] .member-select:has(.profile-photo) { flex:0 0 64px; min-width:64px; }
        [data-profile-picture-only] .member-select:has(.profile-photo) select { appearance:none; min-width:0; color:transparent; cursor:pointer; }
        [data-profile-picture-only] .member-select:has(.profile-photo) select:focus-visible { outline:2px solid var(--primary-color); }
        [data-profile-picture-only] .member-select:has(.profile-photo)::after {
          content:''; position:absolute; inset-inline-end:12px; top:calc(50% - 5px); width:7px; height:7px;
          border:solid var(--primary-text-color); border-width:0 2px 2px 0; transform:rotate(45deg); pointer-events:none;
        }
        [data-profile-picture-only] .member-preview { position:absolute; inset-inline-start:12px; pointer-events:none; }
      }
      .panel-actions button { flex-shrink:0; border-color:transparent; background:transparent; color:var(--primary-color); }
      .action-panel .performer-prompt { flex:0 1 auto; }
      .action-panel:focus { outline:none; }
      .panel-members { display:flex; flex-wrap:wrap; align-items:center; gap:6px; flex-basis:100%; }
      .panel-members button { justify-content:flex-start; max-width:100%; gap:8px; font-weight:500; line-height:1.25; text-align:start; }
      .panel-members button span { min-width:0; overflow-wrap:anywhere; }
      .panel-members .profile-photo { width:24px; height:24px; }
      [data-style="text"] .panel-members button { background:var(--secondary-background-color); color:var(--primary-text-color); }
      @media (hover:hover) {
        .panel-members button:hover:enabled { box-shadow:inset 0 0 0 2px var(--divider-color); }
      }
      .action-panel .error { flex-basis:100%; margin:0; font-size:12px; } .skip-prompt { flex:1; font-size:13px; color:var(--secondary-text-color); }
      button[aria-pressed="true"], button[aria-expanded="true"] { background:var(--secondary-background-color); }
    </style><ha-card></ha-card>`;
    const card=this._card ||= this.shadowRoot.querySelector('ha-card');
    card.replaceChildren();
    delete card.dataset.labels;
    card.dataset.style = this._config.button_style;
    card.dataset.size = this._config.button_size;
    card.dataset.shape = this._config.button_shape;
    card.dataset.spacing = this._config.row_spacing;
    card.toggleAttribute('data-profile-picture-only', this._config.use_profile_picture && this._config.profile_picture_only);
    const addText = (parent, tag, text, cls) => { const el = document.createElement(tag); el.textContent = text; if(cls) el.className = cls; parent.append(el); return el; };
    addText(card, 'h2', this._config.title || (userId === USER_SCOPE_ANYONE ? 'Anyone — Tasks' : userId === USER_SCOPE_ALL ? 'All users — Tasks' : `${member?.display_name || 'User ' + userId} — Tasks`));
    // A message shows inside its own task's panel; anywhere else it would be read as
    // belonging to the wrong row, so it moves up here and says which task it is about.
    if (this._error && !this.errorIsInPanel()) addText(card, 'p', this._errorTask
      ? `${this._errorTask.name}: ${this._error}` : this._error, 'error').setAttribute('role', 'alert');
    for (const {task, message} of this._actionErrors.values()) {
      if (this.errorIsInPanel(task)) continue;
      addText(card, 'p', `${task.name}: ${message}`, 'error').setAttribute('role', 'alert');
    }
    if (!state || ['unavailable', 'unknown'].includes(state.state)) { addText(card, 'p', 'Donetick list unavailable', 'empty'); return; }
    const tasks = this._config.task_view === 'completed' ? [] : this.filteredTasks(state);
    for (const task of this._completed.values()) {
      if (this._config.optimistic_completion && isOneTimeTask(task)) continue;
      if (this._config.task_view === 'completed' || !this.filteredTasks({attributes:{tasks:[task]}}, true).length) continue;
      const index = tasks.findIndex(item => item.task_id === task.task_id);
      // Show feedback on the occurrence clicked, not its newly scheduled successor.
      if (index === -1) tasks.push(task); else tasks[index] = task;
    }
    tasks.sort((a,b) => compareTasks(a,b,this._config.sort_by,this._hass.locale?.language));
    const addProfilePhoto = (target, member, replace = false) => {
      if (!this._config.use_profile_picture || !member?.image) return;
      cachedProfilePhoto(this._hass, state.attributes.config_entry_id, member).then(source => {
        if (!source || !target.isConnected) return;
        const photo = document.createElement('img');
        photo.className = 'profile-photo';
        photo.alt = '';
        photo.referrerPolicy = 'no-referrer';
        photo.onload = () => {
          if (!target.isConnected) return;
          if (replace) target.replaceChildren(photo);
          else target.prepend(photo);
        };
        photo.src = source;
      });
    };
    if (!tasks.length && this._config.task_view !== 'completed') addText(card, 'p', emptyMessage({...this._config,user_id:userId}, member?.display_name || member?.username || `User ${userId}`), 'empty');
    for (const task of tasks) {
      const row = document.createElement('div'); row.className = 'row'; card.append(row);
      const completed = this._completed.has(task.task_id);
      const choosing = this._config.credit_completion === 'choose';
      const performerOpen = this._panel?.taskId === task.task_id && this._panel.kind === 'performer';
      if (completed) row.classList.add('completed');
      if (completed && !this._config.completion_strikethrough) row.classList.add('no-strikethrough');
      if (this._config.show_complete && this._config.complete_control === 'initials') {
        const members = state.attributes.circle_members || [];
        const assignee = members.find(member => member.user_id === task.assigned_to);
        const name = assignee?.display_name || assignee?.username || (task.assigned_to ? `User ${task.assigned_to}` : 'Anyone');
        const button = document.createElement('button'); button.className = 'complete-initials'; row.append(button); button.type = 'button';
        button.disabled = this._pending.has(task.task_id) || completed;
        // The same aria-label as the checkbox, since both controls do the same thing;
        // the assignee is in the title, where it does not repeat on every row.
        button.setAttribute('aria-label', `Complete: ${task.name}`);
        button.title = `Complete: ${task.name} · ${name}`;
        if (choosing) { button.dataset.action = 'performer'; button.dataset.taskId = task.task_id; button.dataset.opener = 'control'; button.setAttribute('aria-expanded', String(performerOpen)); }
        const circle = addText(button, 'span', task.assigned_to
          ? memberInitials(assignee ?? {user_id: task.assigned_to}, members, this._hass.locale?.language) : '');
        addProfilePhoto(circle, assignee, true);
        button.addEventListener('click', () => this.completeAction(task));
      } else if (this._config.show_complete && this._config.complete_control !== 'button') {
        const target = document.createElement('label'); target.className = 'complete-checkbox'; row.append(target);
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
        checkbox.disabled = this._pending.has(task.task_id) || completed; checkbox.checked = this._pending.get(task.task_id) === true || completed;
        checkbox.setAttribute('aria-label', `Complete: ${task.name}`);
        checkbox.title = `Complete: ${task.name}`;
        // No aria-expanded here: unlike the button, role checkbox does not support it.
        if (choosing) { checkbox.dataset.action = 'performer'; checkbox.dataset.taskId = task.task_id; checkbox.dataset.opener = 'control'; }
        checkbox.addEventListener('change', () => this.completeAction(task));
        target.append(checkbox);
      }
      const details = descriptionContent(task.description, state?.attributes.donetick_url);
      const hasDescription = !!(details.text || details.images.length);
      const text = document.createElement(hasDescription ? 'button' : 'div'); text.className = 'task'; row.append(text);
      if (hasDescription) {
      text.type = 'button';
      text.dataset.action = 'details'; text.dataset.taskId = task.task_id;
      text.title = `Show description: ${task.name}`;
      text.setAttribute('aria-label', text.title);
      text.setAttribute('aria-expanded', String(this._panel?.taskId === task.task_id && this._panel.kind === 'details'));
      text.setAttribute('aria-controls', `description-${task.task_id}`);
      text.addEventListener('click', () => this.togglePanel(task, 'details'));
      text.addEventListener('keydown', event => { if (event.key === 'Escape' && this._panel?.kind === 'details') { event.stopPropagation(); this.closePanel(); } });
      }
      const name = addText(text, 'span', task.name, 'name');
      if (this._config.show_points && Number.isFinite(task.points)) {
        const label = `${task.points} ${task.points === 1 ? 'point' : 'points'}`;
        const badge = addText(name, 'span', String(task.points), 'task-points');
        badge.title = `Task value: ${label}`; badge.setAttribute('aria-label', label);
        const star = document.createElement('ha-icon'); star.setAttribute('icon', 'mdi:star-outline');
        star.setAttribute('aria-hidden', 'true'); badge.prepend(star);
      }
      if (hasDescription) {
        const indicator = document.createElement('ha-icon'); indicator.className = 'description-indicator';
        indicator.setAttribute('icon', this._panel?.taskId === task.task_id && this._panel.kind === 'details' ? 'mdi:chevron-up' : 'mdi:chevron-down');
        indicator.setAttribute('aria-hidden', 'true'); name.append(indicator);
      }
    const dateOnly = typeof task.next_due_date === 'string' && ISO_DATE_ONLY_PATTERN.test(task.next_due_date);
      const due = task.next_due_date ? new Date(dateOnly ? `${task.next_due_date}T12:00:00` : task.next_due_date) : null;
      const dueLabel = addText(text, 'span', dueText(task.next_due_date, this._hass.locale?.language, new Date(), this._hass.locale?.time_format, this._config.due_display), 'due');
      if (!completed && isOverdue(task.next_due_date)) dueLabel.classList.add('overdue');
      if (due && !isNaN(due)) {
        const clock = document.createElement('ha-icon'); clock.className = 'due-clock';
        clock.setAttribute('icon', 'mdi:clock'); clock.setAttribute('aria-hidden', 'true'); dueLabel.prepend(clock);
      }
      if (due && !isNaN(due)) dueLabel.title = due.toLocaleString(this._hass.locale?.language, {dateStyle:'full',timeStyle:hasDueTime(task.next_due_date) ? 'short' : undefined});
      const recurrence = this._config.show_recurrence ? recurrenceText(task) : '';
      if (!recurrence && (task.is_recurring ?? task.can_postpone)) {
        const recurring = document.createElement('ha-icon'); recurring.className = 'recurring';
        recurring.setAttribute('icon', 'mdi:autorenew'); recurring.title = 'Recurring task';
        recurring.setAttribute('role', 'img'); recurring.setAttribute('aria-label', 'Recurring task');
        dueLabel.prepend(recurring);
      }
      if (this._config.show_assignee && (userId !== USER_SCOPE_ALL && this._config.include_anyone || userId === USER_SCOPE_ALL && state.attributes.circle_members?.length > 1)) {
        const assignee = state.attributes.circle_members.find(member => member.user_id === task.assigned_to);
        const name = assignee?.display_name || assignee?.username || (task.assigned_to ? `User ${task.assigned_to}` : 'Anyone');
        const label = addText(dueLabel, 'span', '· ', 'assignee');
        label.title = `Assigned to: ${name}`;
        const identity = addText(label, 'span', '', 'profile-identity');
        addText(identity, 'span', name, 'profile-name');
        addProfilePhoto(identity, assignee);
      }
      if (recurrence) {
        const label = addText(text, 'span', recurrence, 'task-recurrence'); label.title = recurrence;
        const icon = document.createElement('ha-icon'); icon.setAttribute('icon', 'mdi:autorenew');
        icon.setAttribute('aria-hidden', 'true'); label.prepend(icon);
      }
      if (this._config.show_labels) {
        const labels = taskLabels(task.labels);
        if (labels.length) {
          row.classList.add('has-labels'); card.dataset.labels = 'true';
          const chips = document.createElement('span'); chips.className = 'task-labels'; text.append(chips);
          for (const label of labels) {
            const chip = addText(chips, 'span', label, 'task-label');
            const colors = this._config.use_label_colors ? labelColors(task.labels, label) : null;
            if (colors) Object.assign(chip.style, colors);
          }
        }
      }
      const actions = document.createElement('div'); actions.className = 'actions'; row.append(actions);
      for (const [label, complete] of [[this._config.complete_label || 'Complete', true], [this._config.postpone_label || 'Skip occurrence', false]]) {
        if (complete && (!this._config.show_complete || this._config.complete_control !== 'button')) continue;
        if (!complete && (!this._config.show_postpone || !task.can_postpone)) continue;
        const button = document.createElement('button'); actions.append(button); button.type = 'button';
        button.disabled = this._pending.has(task.task_id) || completed;
        if (this._config.button_content !== 'label') {
          const icon = document.createElement('ha-icon'); icon.setAttribute('icon', this._config[complete ? 'complete_icon' : 'postpone_icon'] || (complete ? 'mdi:check' : 'mdi:calendar-arrow-right'));
          button.append(icon);
        }
        if (this._config.button_content !== 'icon') button.append(document.createTextNode(label));
        const color = actionColor(this._config[complete ? 'complete_color' : 'postpone_color']);
        if (color) button.style.setProperty(this._config.button_style === 'filled' ? 'background-color' : 'color', color);
        button.title = `${label}: ${task.name}`;
        button.setAttribute('aria-label', button.title);
        if (!complete) { button.dataset.action = 'skip'; button.dataset.taskId = task.task_id; button.setAttribute('aria-expanded', String(this._panel?.taskId === task.task_id && this._panel.kind === 'skip')); }
        if (complete && choosing) { button.dataset.action = 'performer'; button.dataset.taskId = task.task_id; button.dataset.opener = 'control'; button.setAttribute('aria-expanded', String(performerOpen)); }
        button.addEventListener('click', () => complete ? this.completeAction(task) : this.togglePanel(task, 'skip'));
      }
      if (this._config.show_due_date) {
      const changeDate = document.createElement('button'); changeDate.type = 'button';
      changeDate.className = 'date-action';
      const dateLabel = this._config.due_date_label || 'Change due date';
      if (this._config.button_content !== 'label') {
        const icon = document.createElement('ha-icon'); icon.setAttribute('icon', this._config.due_date_icon || 'mdi:calendar-edit'); changeDate.append(icon);
      }
      if (this._config.button_content !== 'icon') changeDate.append(document.createTextNode(dateLabel));
      const dueColor = actionColor(this._config.due_date_color);
      if (dueColor) changeDate.style.setProperty(this._config.button_style === 'filled' ? 'background-color' : 'color', dueColor);
      changeDate.disabled = this._pending.has(task.task_id) || completed;
      changeDate.title = `${dateLabel}: ${task.name}`; changeDate.setAttribute('aria-label', changeDate.title);
      changeDate.dataset.action = 'date'; changeDate.dataset.taskId = task.task_id;
      changeDate.setAttribute('aria-expanded', String(this._panel?.taskId === task.task_id && this._panel.kind === 'date'));
      changeDate.addEventListener('click', () => this.togglePanel(task, 'date')); actions.append(changeDate);
      }
      // With nobody to offer the action would open an empty panel, so it stays away.
      if (this._config.show_complete_as && performerChoices(state, task).length) {
        const completeAs = document.createElement('button'); completeAs.type = 'button';
        const label = this._config.complete_as_label || 'Complete as';
        if (this._config.button_content !== 'label') {
          const icon = document.createElement('ha-icon'); icon.setAttribute('icon', this._config.complete_as_icon || 'mdi:account-check-outline'); completeAs.append(icon);
        }
        if (this._config.button_content !== 'icon') completeAs.append(document.createTextNode(label));
        const color = actionColor(this._config.complete_as_color);
        if (color) completeAs.style.setProperty(this._config.button_style === 'filled' ? 'background-color' : 'color', color);
        completeAs.disabled = this._pending.has(task.task_id) || completed;
        completeAs.title = `${label}: ${task.name}`; completeAs.setAttribute('aria-label', completeAs.title);
        completeAs.dataset.action = 'performer'; completeAs.dataset.taskId = task.task_id; completeAs.dataset.opener = 'row';
        completeAs.setAttribute('aria-expanded', String(performerOpen));
        completeAs.addEventListener('click', () => this.togglePanel(task, 'performer', 'row')); actions.append(completeAs);
      }
      if (this._config.show_reassign) {
        const reassign = document.createElement('button'); reassign.type = 'button';
        const label = this._config.reassign_label || 'Reassign';
        if (this._config.button_content !== 'label') {
          const icon = document.createElement('ha-icon'); icon.setAttribute('icon', this._config.reassign_icon || 'mdi:account-switch-outline'); reassign.append(icon);
        }
        if (this._config.button_content !== 'icon') reassign.append(document.createTextNode(label));
        const color = actionColor(this._config.reassign_color);
        if (color) reassign.style.setProperty(this._config.button_style === 'filled' ? 'background-color' : 'color', color);
        reassign.disabled = this._pending.has(task.task_id) || completed;
        reassign.title = `${label}: ${task.name}`; reassign.setAttribute('aria-label', reassign.title);
        reassign.dataset.action = 'assign'; reassign.dataset.taskId = task.task_id;
        reassign.setAttribute('aria-expanded', String(this._panel?.taskId === task.task_id && this._panel.kind === 'assign'));
        reassign.addEventListener('click', () => this.togglePanel(task, 'assign')); actions.append(reassign);
      }
      if (!actions.childElementCount) actions.remove();
      if (this._panel?.taskId === task.task_id) this.renderPanel(row, task, addText, details, addProfilePhoto);
    }
    if (this._config.task_view !== 'pending') {
      const history = completedTasks(state, this._config.user_id, new Date(), this._config);
      const period = Number(this._config.completed_days) === 1 ? 'today' : `in the last ${this._config.completed_days} days`;
      addText(card, 'h3', `Completed ${period} · ${history.length}`, 'history-heading');
      if (!history.length) {
        const message = this._config.labels.length || this._config.exclude_labels.length
          ? `No completed tasks ${period} match the task filters`
          : this._config.completed_filter === 'matching' ? `No completed tasks ${period} match the task date filter` : `No tasks completed ${period}`;
        addText(card, 'p', message, 'empty');
      }
      for (const task of history) {
        const row = document.createElement('div'); row.className = 'row completed history-row'; row.dataset.uid = task.uid; card.append(row);
        const check = document.createElement('ha-icon'); check.className = 'history-check'; check.setAttribute('icon','mdi:check-circle-outline'); check.setAttribute('aria-label','Completed'); row.append(check);
        const text = document.createElement('div'); text.className = 'task'; row.append(text);
        addText(text, 'span', task.name, 'name');
        const performer = state.attributes.circle_members?.find(member => member.user_id === task.completed_by);
        const name = performer?.display_name || performer?.username || (task.completed_by ? `User ${task.completed_by}` : 'Unknown user');
        const time = Number(this._config.completed_days) > 1
          ? new Date(task.completed_at).toLocaleString(this._hass.locale?.language, {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:this._hass.locale?.time_format === '12' ? true : this._hass.locale?.time_format === '24' ? false : undefined})
          : new Date(task.completed_at).toLocaleTimeString(this._hass.locale?.language, {hour:'2-digit', minute:'2-digit', hour12:this._hass.locale?.time_format === '12' ? true : this._hass.locale?.time_format === '24' ? false : undefined});
        const attribution = addText(text, 'span', `${time} · `, 'due');
        const identity = addText(attribution, 'span', '', 'profile-identity');
        identity.title = `Completed by: ${name}`;
        addText(identity, 'span', name, 'profile-name');
        addProfilePhoto(identity, performer);
      }
    }
    if (focusedField) this.shadowRoot.querySelector(`[data-field="${focusedField}"]`)?.focus();
  }
  renderPanel(row, task, addText, details, addProfilePhoto) {
    const panel = this._panel;
    if (panel.kind === 'details') {
      if (!details.text && !details.images.length) { this._panel = null; return; }
      const description = document.createElement('div'); description.className = 'description';
      description.id = `description-${task.task_id}`;
      description.textContent = details.text;
      for (const image of details.images) {
        const link = document.createElement('a');
        link.href = image.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = image.label;
        description.append(link);
      }
      row.after(description); return;
    }
    const busy = this._pending.has(task.task_id);
    const form = document.createElement('form'); form.className = 'action-panel'; row.after(form);
    const controls = document.createElement('div'); controls.className = 'panel-actions';
    const draftDate = () => {
      const value = `${panel.date}T${panel.time}`;
      const date = new Date(value);
      return !isNaN(date) && localDateTime(date) === (value.length === 16 ? value + ':00' : value) ? date : null;
    };
    const changed = () => panel.kind === 'skip' || panel.kind === 'performer' || (panel.kind === 'assign'
      ? panel.assignedTo !== (task.assigned_to ?? null)
      : draftDate() && (!task.next_due_date || localDateTime(draftDate()) !== localDateTime(task.next_due_date)));
    let save;
    const updateSave = () => {
      if (!save) return;
      save.disabled = busy || !changed()
        || (panel.kind === 'assign' && panel.assignedTo !== null && !assignableMembers(this._hass.states[this._config.entity], task, this._config.allow_any_assignee).some(member => member.user_id === panel.assignedTo))
        || (panel.kind === 'performer' && !performerChoices(this._hass.states[this._config.entity], task).some(member => member.user_id === panel.performer));
    };
    form.setAttribute('aria-label', `${panel.kind === 'date' ? 'Change due date' : panel.kind === 'assign' ? 'Reassign' : panel.kind === 'performer' ? 'Complete as' : 'Skip occurrence'}: ${task.name}`);
    const iconButton = (label, icon, handler) => {
      const node=document.createElement('button'); node.type='button'; node.disabled=busy;
      node.title=label; node.setAttribute('aria-label',label); node.dataset.field=`control-${label}`;
      const glyph=document.createElement('ha-icon'); glyph.setAttribute('icon',icon); node.append(glyph);
      if (handler) node.addEventListener('click',handler); controls.append(node); return node;
    };
    const addSelectionPhoto = (select, members) => {
      if (!this._config.use_profile_picture) return;
      const field = document.createElement('div');
      field.className = 'member-select';
      select.replaceWith(field);
      field.append(select);
      let preview;
      const update = () => {
        preview?.remove();
        preview = document.createElement('span');
        preview.className = 'member-preview';
        select.before(preview);
        addProfilePhoto(preview, members.find(member => String(member.user_id) === select.value));
      };
      select.addEventListener('change', update);
      update();
    };
    const field = (type, label, value, handler) => {
      const input=document.createElement('input'); input.type=type; input.required=true;
      input.value=value; input.disabled=busy; input.dataset.field=type;
      input.style.colorScheme=this._hass.themes?.darkMode ? 'dark' : 'light';
      input.setAttribute('aria-label',label); input.title=label;
      input.addEventListener('input',handler); form.append(input); return input;
    };
    if (panel.kind === 'date') {
      if (customElements.get('ha-form')) {
        form.classList.add('date-panel');
        const fields = document.createElement('ha-form'); fields.dataset.field = 'date-fields';
        fields.dataset.withTime = String(panel.showTime);
        fields.setAttribute('aria-label', 'Due date and time');
        fields.hass = this._hass; fields.disabled = busy;
        fields.computeLabel = schema => schema.name === 'date' ? 'Due date' : '';
        fields.schema = [{name:'',type:'grid',column_min_width:'150px',schema:[
          // Save validates the date below; omitting required avoids HA's empty hint row.
          {name:'date',selector:{date:{}}},
          ...(panel.showTime ? [{name:'time',required:true,selector:{time:{no_second:true}}}] : [])
        ]}];
        fields.data = {date:panel.date,time:panel.time};
        fields.addEventListener('value-changed', event => {
          event.stopPropagation();
          const values = event.detail.value;
          if ('date' in values) panel.date = values.date || '';
          if ('time' in values) panel.time = values.time || '';
          updateSave();
          if (!fields.isConnected) this.render();
        });
        form.append(fields);
      } else {
      field('date','Due date',panel.date,event => { panel.date=event.target.value; updateSave(); });
      if (panel.showTime) {
        const input=field('time',`Time (${Intl.DateTimeFormat().resolvedOptions().timeZone})`,panel.time,event => { panel.time=event.target.value; updateSave(); }); input.step='1';
      }
      }
      const time=iconButton(panel.showTime ? 'Hide time' : 'Set time','mdi:clock-outline', () => { panel.showTime=!panel.showTime; this.render(); });
      time.setAttribute('aria-expanded',String(panel.showTime));
    } else if (panel.kind === 'assign') {
      const state = this._hass.states[this._config.entity];
      const members = assignableMembers(state, task, this._config.allow_any_assignee);
      const select = document.createElement('select'); select.required = true; select.disabled = busy;
      select.style.colorScheme = this._hass.themes?.darkMode ? 'dark' : 'light';
      select.dataset.field = 'assignee'; select.setAttribute('aria-label', 'Assigned user');
      const anyone = document.createElement('option'); anyone.value = ASSIGNEE_ANYONE_OPTION; anyone.textContent = 'Anyone'; select.append(anyone);
      for (const member of members) {
        const option = document.createElement('option'); option.value = String(member.user_id); option.textContent = member.display_name || member.username || `User ${member.user_id}`; select.append(option);
      }
      select.value = panel.assignedTo === null ? ASSIGNEE_ANYONE_OPTION : String(panel.assignedTo);
      select.addEventListener('change', event => { panel.assignedTo = event.target.value === ASSIGNEE_ANYONE_OPTION ? null : Number(event.target.value); updateSave(); }); form.append(select);
      addSelectionPhoto(select, members);
    } else if (panel.kind === 'performer') {
      const members = performerChoices(this._hass.states[this._config.entity], task, this.lastPerformer());
      if (!members.length) { this._panel = null; form.remove(); return; }
      addText(form, 'span', 'Complete as…', 'skip-prompt performer-prompt');
      // Anyone is absent on purpose: a completion is credited to a person, and leaving it
      // to the token owner is what the plain completion control already does.
      if (this._config.complete_as_picker !== 'dropdown') {
        form.tabIndex = -1;
        const picker = document.createElement('div'); picker.className = 'panel-members'; form.append(picker);
        for (const member of members) {
          const name = member.display_name || member.username || `User ${member.user_id}`;
          const choice = document.createElement('button'); choice.type = 'button'; choice.disabled = busy;
          // The full name, not initials: two members can share initials, and a tablet
          // never shows a tooltip.
          choice.className = 'profile-identity';
          addText(choice, 'span', name, 'profile-name');
          choice.title = `Complete as ${name}`;
          choice.setAttribute('aria-label', choice.title); choice.dataset.field = `performer-${member.user_id}`;
          // One tap books it: picking the person is the confirmation.
          choice.addEventListener('click', () => this.act(task, true, undefined, undefined, member.user_id));
          picker.append(choice);
          addProfilePhoto(choice, member);
        }
      } else {
      const select = document.createElement('select'); select.required = true; select.disabled = busy;
      select.style.colorScheme = this._hass.themes?.darkMode ? 'dark' : 'light';
      select.dataset.field = 'performer'; select.setAttribute('aria-label', 'Completed by');
      for (const member of members) {
        const option = document.createElement('option'); option.value = String(member.user_id);
        option.textContent = member.display_name || member.username || `User ${member.user_id}`;
        select.append(option);
      }
      select.value = String(panel.performer);
      select.addEventListener('change', event => { panel.performer = Number(event.target.value); updateSave(); }); form.append(select);
      addSelectionPhoto(select, members);
      }
    } else addText(form,'span','Move to the next scheduled date?', 'skip-prompt');
    if (panel.kind !== 'performer' || this._config.complete_as_picker === 'dropdown') {
    save = document.createElement('button'); save.type = 'submit'; save.className = 'save-action';
    const saveIcon = document.createElement('ha-icon');
    saveIcon.setAttribute('icon', panel.kind === 'skip' ? 'mdi:skip-next-outline' : panel.kind === 'performer' ? 'mdi:check' : 'mdi:content-save-outline');
    save.append(saveIcon);
    save.setAttribute('aria-label', panel.kind === 'date' ? 'Save due date' : panel.kind === 'assign' ? 'Save assignee' : panel.kind === 'performer' ? 'Confirm completion' : 'Confirm skip');
    save.title = save.getAttribute('aria-label');
    controls.append(save); updateSave();
    }
    form.append(controls);
    const errorMessage = this._errorTask?.task_id === task.task_id ? this._error : this._actionErrors.get(task.task_id)?.message;
    if (errorMessage) { const error=addText(form,'p',errorMessage,'error'); error.setAttribute('role','alert'); }
    form.addEventListener('keydown',event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); this.closePanel(); } });
    form.addEventListener('submit',event => {
      event.preventDefault(); if (busy || !form.reportValidity() || form.querySelector('ha-form')?.reportValidity?.() === false) return;
      if (panel.kind === 'skip') { this.act(task,false); return; }
      if (panel.kind === 'performer') {
        // Chips have no preselection to confirm: only tapping a person books.
        if (this._config.complete_as_picker !== 'dropdown') return;
        if (!performerChoices(this._hass.states[this._config.entity], task).some(member => member.user_id === panel.performer)) { this._error = 'Choose someone from the circle'; this._errorTask = task; this.render(); return; }
        this.act(task, true, undefined, undefined, panel.performer); return;
      }
      if (panel.kind === 'assign') {
        if (panel.assignedTo !== null && !assignableMembers(this._hass.states[this._config.entity], task, this._config.allow_any_assignee).some(member => member.user_id === panel.assignedTo)) { this._error = 'Choose an eligible assignee'; this._errorTask = task; this.render(); return; }
        if (!changed()) return;
        this.act(task, false, undefined, panel.assignedTo); return;
      }
      const date = draftDate();
      if (!date) { this._error='Choose a valid date and time'; this._errorTask = task; this.render(); return; }
      if (!changed()) return;
      this.act(task,false,date.toISOString());
    });
  }
}
const EDITOR_DEFAULTS = {
  task_view:'both',
  completed_days:1, completed_filter:COMPLETED_FILTER_ALL, completed_limit:0,
  row_spacing:'auto',
  optimistic_completion:false, completion_strikethrough:true, use_profile_picture:true, profile_picture_only:false, credit_completion:'assignee', complete_as_picker:'chips',
  display_filters:[], label_match:LABEL_MATCH_ANY, exclude_label_match:LABEL_MATCH_ANY, sort_by:'due_date', upcoming_days:7, include_anyone:false, due_display:'date', show_labels:false, show_points:false, show_recurrence:false, use_label_colors:false, show_assignee:true, show_complete:true, show_complete_as:false, show_postpone:true, show_due_date:true, show_reassign:true, allow_any_assignee:false, complete_control:'checkbox', button_style:'text', button_size:'compact',
  button_shape:'rounded', button_content:'icon', complete_label:'Complete', postpone_label:'Skip occurrence',
  due_date_label:'Change due date', complete_icon:'mdi:check', postpone_icon:'mdi:calendar-arrow-right',
  due_date_icon:'mdi:calendar-edit', reassign_label:'Reassign', reassign_icon:'mdi:account-switch-outline', complete_as_label:'Complete as', complete_as_icon:'mdi:account-check-outline',
  complete_color:'primary', postpone_color:'primary', due_date_color:'primary', reassign_color:'primary', complete_as_color:'primary'
};
const STYLE_PRESETS = {
  todo:{complete_control:'checkbox',button_style:'text',button_size:'compact',button_shape:'rounded',button_content:'icon'},
  labeled:{complete_control:'checkbox',button_style:'text',button_size:'compact',button_shape:'rounded',button_content:'icon_and_label'},
  outlined:{complete_control:'checkbox',button_style:'outlined',button_size:'normal',button_shape:'rounded',button_content:'icon'},
  filled:{complete_control:'checkbox',button_style:'filled',button_size:'normal',button_shape:'rounded',button_content:'icon'}
};
const ACTION_OVERRIDES = ['complete','postpone','due_date','reassign','complete_as'].flatMap(action=>['label','icon','color'].map(part=>`${action}_${part}`));
const EDITOR_LABELS = {allow_any_assignee:'Allow assigning any circle member',entity:'Donetick task list',user_id:'Assigned user',include_anyone:'Include tasks assigned to Anyone',display_filters:'Pending task dates',show_points:'Show task points',show_recurrence:'Show recurrence',upcoming_days:'Days ahead',include_overdue:'Include overdue tasks',due_display:'Due date display',title:'Card title (optional)',appearance_preset:'Starting style',appearance:'Appearance',complete_control:'Complete tasks with',use_profile_picture:'Use profile picture if available',profile_picture_only:'Profile pictures only',button_style:'Action button style',button_size:'Tap target size',button_shape:'Button corners',button_content:'Show on action buttons'};
const EDITOR_HELP = {
  task_view:'Show pending tasks, completed occurrences, or both. Completed entries are read-only and attributed to the person who completed them.',
  completed_days:'Today is 1 day. Leave empty for today. Includes today and the previous days, up to 7 days of history. The most recent completions appear first.',
  completed_filter:'All completions includes tasks finished in this period regardless of their due date. Match task date filter uses the occurrence’s original due date, so Tomorrow’s next occurrence does not hide a task completed today.',
  completed_limit:'Maximum completed entries to show, newest first. Use 0 for all matching entries. Does not limit pending tasks.',
  show_points:'Show a small points badge beside the task name. Tasks without points omit the badge.',
  show_recurrence:'Show the recurrence on its own muted line, including the unit for interval schedules.',
  row_spacing:'Auto adds space to tasks with visible labels. Compact keeps all rows tight; Comfortable adds space to every task.',
  labels:'Filter by selected labels. An empty selection adds no restriction. Choices come from this list’s tasks; set the integration’s task window to 0 to include distant tasks.',
  exclude_labels:'Hide tasks with matching labels. This also applies to completed tasks.',
  label_match:'Any (OR) includes tasks with at least one selected label. All (AND) requires every selected label.',
  exclude_label_match:'Any (OR) hides tasks with at least one selected label. All (AND) hides tasks only when every selected label is present.',
  show_labels:'Show small label chips below each task’s due date. Long names wrap within the task column.',
  use_label_colors:'Use each label’s Donetick background color and matching readable text. Labels without a valid color keep the neutral style.',
  entity:'Choose All Tasks to make tasks for every circle user available.',
  user_id:'Show one user’s tasks, all users, or only tasks assigned to Anyone. Unless Credit completion to is set to a fixed user or Ask who completed it, completion credits the current assignee by default, or the API token owner for Anyone tasks.',
  include_anyone:'Show Anyone tasks alongside the selected user’s tasks, using the same date filters and sorting.',
  show_assignee:'Show the assigned name beside the due date. Available when the list can contain multiple users.',
  allow_any_assignee:'Selecting someone outside a task’s eligible assignees adds them to that list, or replaces the only person on it. Added members may receive future assignments under the existing rotation strategy. Requires permission to edit the task.',
  show_reassign:'Show a user-switch action on each row. Changes are saved only after confirmation.',
  show_complete_as:'Complete a task for another assignee, or anyone in the circle when nobody is assigned.',
  show_complete:'Show the completion checkbox or button. Turn off for a display-only task list.',
  show_postpone:'Show Skip occurrence for tasks with a recurring schedule.',
  show_due_date:'Show the action to choose a due date manually, including for one-off tasks.',
  display_filters:'Show tasks in any selected group. Leave empty for all tasks. Today includes deadlines earlier today; Future starts tomorrow. Choose Overdue to include past deadlines and Without a due date for undated tasks.',
  due_display:'Show a date, relative time such as Tomorrow or In 3 days, or both. The full due date is always available in the tooltip.',
  sort_by:'Due date: earliest first, undated last. Priority: urgent first, then due date. Name: A–Z using your HA language.',
  upcoming_days:'Maximum days ahead; leave empty or use 0 for no limit. The integration’s task window must also include those days.',
  title:'Leave empty to use the selected user’s name.',
  appearance_preset:'Choose a ready-made style. Applying a preset resets custom action icons, labels and colors.',
  use_profile_picture:'Show Donetick profile photos on completion circles, in member pickers, and beside assigned and completed-by names.',
  profile_picture_only:'Hide displayed names where a profile photo is shown. Names stay available in dropdown options and to screen readers.',
  complete_control:'Checkbox and Initials circle stay on the left; Button places completion beside the other actions on the right. The circle shows the assignee’s profile photo or initials. It stays empty for an Anyone task.',
  button_style:'Flat follows HA todo styling. Filled uses the action color as its background.',
  button_size:'Compact: 44 px. Standard: 48 px. Large: 52 px. All remain easy to tap.',
  button_content:'Icons save space. Labels explain actions, but may make narrow cards wider.',
  button_shape:'Changes action buttons; the completion checkbox stays the same.'
};
Object.assign(EDITOR_LABELS, {optimistic_completion:'Mark completed immediately', completion_strikethrough:'Strike through tasks when completing', credit_completion:'Credit completion to', complete_as_picker:'Complete as picker'});
Object.assign(EDITOR_HELP, {
  optimistic_completion:'Show completion immediately while Donetick processes it. If it fails, restore the task, refresh its data and show the error.',
  completion_strikethrough:'Strike through the task name during completion feedback.',
  credit_completion:'Choose the task assignee, ask who completed it, or always credit a specific Donetick member or mapped Home Assistant user. Donetick can reject a fixed member who is not allowed to complete that task.',
  complete_as_picker:'Chips complete with one tap. A dropdown asks for confirmation.'
});
EDITOR_LABELS.task_view = 'Task view';
Object.assign(EDITOR_LABELS, {completed_days:'History period (days)',completed_filter:'Completed tasks to include',completed_limit:'Maximum completed entries'});
export function actionColor(value) {
  if (!value || value === 'none') return null;
  if (value === 'primary' || value === 'accent') return `var(--${value}-color)`;
  if (CSS_COLOR_TOKEN_PATTERN.test(value)) return `var(--${value}-color, ${value})`;
  return value;
}
class DonetickUserTodoEditor extends HTMLElement {
  constructor() {
    super(); this.attachShadow({mode:'open'});
    this._expandedGroups=new Map();this._groupSchemas=new Map();
    this.shadowRoot.addEventListener('expanded-will-change',event=>{
      const group=event.composedPath().find(node=>node.localName==='ha-form-expandable');
      const name=group?.schema?.name;
      if (!this._groupSchemas.has(name) || typeof event.detail?.expanded !== 'boolean') return;
      this._expandedGroups.set(name,event.detail.expanded);
      if (event.detail.expanded) this._panelResizeAfter=Date.now()+350;
      this.render();
      this.scheduleLayoutRefresh();
    });
  }
  connectedCallback() { this.ensureForm(); }
  scheduleLayoutRefresh() {
    if (typeof requestAnimationFrame !== 'function') return;
    if (this._layoutFrame) cancelAnimationFrame(this._layoutFrame);
    this._layoutFrame=requestAnimationFrame(()=>{
      this._layoutFrame=requestAnimationFrame(()=>{
        this._layoutFrame=0;
        const refresh=()=>{
          this._layoutTimer=0;
          const visit=root=>root.querySelectorAll('*').forEach(element=>{
            if (element.localName==='ha-expansion-panel' && element.expanded) {
              const container=element.shadowRoot?.querySelector('.container');
              if (container) {
                container.style.removeProperty('height');
                container.style.overflow='initial';
              }
            }
            if (element.shadowRoot) visit(element.shadowRoot);
          });
          visit(this.shadowRoot);
          this._form?.dispatchEvent(new Event('iron-resize',{bubbles:true,composed:true}));
          this.dispatchEvent(new Event('iron-resize',{bubbles:true,composed:true}));
        };
        const delay=Math.max(0,(this._panelResizeAfter || 0)-Date.now());
        if (this._layoutTimer) clearTimeout(this._layoutTimer);
        this._layoutTimer=delay ? setTimeout(refresh,delay) : (refresh(),0);
      });
    });
  }
  disconnectedCallback() {
    if (this._layoutFrame) cancelAnimationFrame(this._layoutFrame);
    if (this._layoutTimer) clearTimeout(this._layoutTimer);
  }
  async ensureForm() {
    if (customElements.get('ha-form') || this._loading) return;
    this._loading=true;
    try {
      const helpers=await window.loadCardHelpers();
      const card=await helpers.createCardElement({type:'entities',entities:[]});
      await card.constructor.getConfigElement();
      if (!customElements.get('ha-form')) throw new Error('HA form controls are unavailable');
      this._loadError='';
    } catch { this._loadError='Could not load Home Assistant editor controls. Reload the dashboard and reopen this editor.'; }
    finally { this._loading=false; this.render(); }
  }
  setConfig(config) {
    if (JSON.stringify(config) === JSON.stringify(this._config)) return;
    this._config={...config}; this.render();
  }
  set hass(hass) {
    const previous = this._hass;
    const lists = Object.entries(hass.states).filter(([id,state])=>id.startsWith('todo.') && state.attributes.circle_members);
    const unchanged = previous && previous !== hass && samePresentation(previous,hass)
      && previous.entities === hass.entities && previous.devices === hass.devices && previous.areas === hass.areas
      && this._editorLists?.length === lists.length
      && lists.every(([id,state],index)=>this._editorLists[index][0] === id && this._editorLists[index][1] === state);
    this._hass=hass; this._editorLists=lists;
    if (!unchanged) this.render();
  }
  preset() {
    if (ACTION_OVERRIDES.some(key=>this._config[key] && this._config[key] !== EDITOR_DEFAULTS[key])) return 'custom';
    return Object.keys(STYLE_PRESETS).find(name=>Object.entries(STYLE_PRESETS[name]).every(([key,value])=>(this._config[key] ?? EDITOR_DEFAULTS[key])===value)) || 'custom';
  }
  formChanged(event) {
    event.stopPropagation();
    const values=event.detail.value;
    const config={...this._config};
    for (const [key,value] of Object.entries(values)) {
      if (key==='appearance_preset' || JSON.stringify(value)===JSON.stringify(this._formData[key])) continue;
      if (key==='display_filters') {
        config.display_filters=value || [];
        delete config.display_filter;
        delete config.include_overdue;
      }
      // Preserve an explicitly cleared editable field across HA's setConfig
      // feedback so displayed defaults do not interrupt typing a replacement.
      else if ((['upcoming_days','completed_days','completed_limit'].includes(key) || ACTION_OVERRIDES.includes(key)) && (value==='' || value===undefined || value===null)) config[key]=null;
      else if (value==='' || value===undefined || value===null) delete config[key];
      else config[key]=key==='user_id' && ![USER_SCOPE_ALL,USER_SCOPE_ANYONE].includes(value) ? Number(value) : value;
    }
    if (values.appearance_preset !== this._formData.appearance_preset && STYLE_PRESETS[values.appearance_preset]) {
      Object.assign(config,STYLE_PRESETS[values.appearance_preset]);
      for (const key of ACTION_OVERRIDES) delete config[key];
    }
    const state=this._hass.states[config.entity];
    if (config.user_id === USER_SCOPE_ANYONE) delete config.anyone_only;
    if (state?.attributes.donetick_user_id !== undefined && config.user_id !== USER_SCOPE_ANYONE) config.user_id=state.attributes.donetick_user_id;
    else if (config.entity !== this._config.entity) {
      const members=state?.attributes.circle_members || [];
      if (config.user_id !== USER_SCOPE_ALL && config.user_id !== USER_SCOPE_ANYONE && !members.some(member=>member.user_id===config.user_id)) {
        if (members.length) config.user_id=members[0].user_id;
        else delete config.user_id;
      }
    }
    if (JSON.stringify(config) === JSON.stringify(this._config)) return;
    this._config=config;
    this.dispatchEvent(new CustomEvent('config-changed',{detail:{config},bubbles:true,composed:true}));
    this.render();
  }
  render() {
    if (!this._hass || !this._config) return;
    if (!customElements.get('ha-form')) {
      this.shadowRoot.textContent=this._loadError || 'Loading Home Assistant editor controls…';
      if (!this._loadError) this.ensureForm();
      return;
    }
    if (!this._form) {
      this.shadowRoot.innerHTML='<style>:host{display:block}ha-form{display:block}ha-alert{display:block;margin-bottom:16px}ha-alert[hidden]{display:none}</style>';
      this._warning=document.createElement('ha-alert');this._warning.setAttribute('alert-type','info');this.shadowRoot.append(this._warning);
      this._form=document.createElement('ha-form');this.shadowRoot.append(this._form);
      this._form.computeLabel=schema=>schema.title || {row_spacing:'Task spacing',show_labels:'Show labels',use_label_colors:'Use Donetick label colors',label_match:'Match included labels',labels:'Include labels',exclude_label_match:'Match excluded labels',exclude_labels:'Exclude labels',sort_by:'Sort tasks by',show_assignee:'Show assigned user',show_complete:'Complete task',show_postpone:'Skip occurrence',show_due_date:'Change due date',show_reassign:'Reassign task',show_complete_as:'Complete as'}[schema.name] || EDITOR_LABELS[schema.name] || schema.name;
      this._form.computeHelper=schema=>EDITOR_HELP[schema.name] || (schema.name.endsWith('_color') ? 'Theme color. Used for the icon/text, or the background of filled buttons.' : schema.name.endsWith('_icon') ? 'Choose an icon using HA’s searchable icon picker.' : schema.name.endsWith('_label') ? 'Also used in tooltips and accessibility labels, even with icons only.' : undefined);
      this._form.addEventListener('value-changed',event=>this.formChanged(event));
    }
    const entities=Object.keys(this._hass.states).filter(id=>id.startsWith('todo.') && this._hass.states[id].attributes.circle_members);
    const members=this._hass.states[this._config.entity]?.attributes.circle_members || [];
    const mappedHaUsers=this._hass.states[this._config.entity]?.attributes.donetick_mapped_ha_users || [];
    const owner=this._hass.states[this._config.entity]?.attributes.donetick_user_id;
    const ownerMember=members.find(member=>member.user_id === owner);
    const userOptions=owner === undefined
      ? [...(members.length > 1 ? [[USER_SCOPE_ALL,'All users']] : []), [USER_SCOPE_ANYONE,'Anyone tasks only'], ...members.map(member=>[String(member.user_id),member.display_name || member.username || `User ${member.user_id}`])]
      : [[String(owner),`${ownerMember?.display_name || ownerMember?.username || `User ${owner}`} — list owner`],[USER_SCOPE_ANYONE,'Anyone tasks only']];
    const activeMembers=members.filter(member=>member.is_active !== false);
    const memberName=member=>member.display_name || member.username || `User ${member.user_id}`;
    const countNames=items=>items.reduce((counts,item)=>counts.set(item.name,(counts.get(item.name)||0)+1),new Map());
    const memberNameCounts=countNames(activeMembers.map(member=>({name:memberName(member)})));
    const haUsers=mappedHaUsers.filter(user=>activeMembers.some(member=>member.user_id===Number(user.donetick_user_id)));
    const haNameCounts=countNames(haUsers.map(user=>({name:user.name})));
    const creditCompletionOptions=[
      ['assignee','The task assignee'],['choose','Ask who completed it'],
      ...activeMembers.map(member=>[
        `donetick:${member.user_id}`,
        `Always credit ${memberName(member)}${memberNameCounts.get(memberName(member))>1 ? ` (Donetick #${member.user_id})` : ' (Donetick)'}`
      ]),
      ...haUsers.map(user=>[
        `ha:${user.user_id}`,
        `Always credit ${user.name}${haNameCounts.get(user.name)>1 ? ` (HA ${user.user_id})` : ''} → Donetick: ${memberName(activeMembers.find(member=>member.user_id===Number(user.donetick_user_id)))}`
      ])
    ];
    const selectedCredit=this._config.credit_completion;
    const unavailableDonetickCredit=typeof selectedCredit==='string' ? DONETICK_CREDIT_PATTERN.exec(selectedCredit) : null;
    const unavailableHaCredit=typeof selectedCredit==='string' ? HA_CREDIT_PATTERN.exec(selectedCredit) : null;
    if ((unavailableDonetickCredit || unavailableHaCredit)
      && !creditCompletionOptions.some(([value])=>value===selectedCredit)) {
      creditCompletionOptions.push([selectedCredit,unavailableHaCredit
        ? `Unavailable Home Assistant mapping (${unavailableHaCredit[1]})`
        : `Unavailable Donetick member (#${unavailableDonetickCredit[1]})`]);
    }
    const filters=dateFilters(this._config);
    // Keep selected names available when no current task has that label.
    const attributes=this._hass.states[this._config.entity]?.attributes || {};
    const labels=[...new Set([...[...(attributes.tasks || []),...(attributes.anyone_tasks || []),...(attributes.completed_tasks || [])].flatMap(task=>taskLabels(task.labels)), ...taskLabels(this._config.labels),...taskLabels(this._config.exclude_labels)])]
      .sort((a,b)=>a.localeCompare(b,this._hass.locale?.language));
    this._warning.hidden=owner !== undefined || !!members.length;
    this._warning.textContent='Select a Donetick list with circle members to choose its users. The integration must be loaded.';
    const select=(name,options)=>({name,selector:{select:{mode:'dropdown',options:options.map(([value,label])=>({value,label}))}}});
    this._groupSchemas.clear();
    const group=(name,title,schema)=>{
      const expanded=this._expandedGroups.get(name) ?? ['basics','filters'].includes(name);
      this._groupSchemas.set(name,schema);
      // HA creates nested forms even in collapsed panels. Keep expensive
      // selectors unmounted until opened, and remove them again when closed.
      return {name,title,type:'expandable',flatten:true,expanded,schema:expanded ? schema : []};
    };
    const hasPending = this._config.task_view !== 'completed';
    const hasCompleted = this._config.task_view !== 'pending';
    const matchesCompleted = hasCompleted && this._config.completed_filter === 'matching';
    const labelOptions = labels.map(label=>({value:label,label}));
    const labelFields = [['labels','label_match'],['exclude_labels','exclude_label_match']].flatMap(([names, match])=>[
      {name:names,selector:{select:{mode:'dropdown',multiple:true,options:labelOptions}}},
      ...(taskLabels(this._config[names]).length > 1
        ? [select(match,[[LABEL_MATCH_ANY,'Any selected label (OR)'],[LABEL_MATCH_ALL,'All selected labels (AND)']])] : [])
    ]);
    const actionGroup=(action,title)=>{
      const fields=[{name:`${action}_icon`,selector:{icon:{}}},{name:`${action}_label`,selector:{text:{}}},{name:`${action}_color`,selector:{ui_color:{default_color:'primary'}}}];
      fields.forEach((field,index)=>{EDITOR_LABELS[field.name]=`${title} · ${['Icon','Label','Color'][index]}`;});
      return {name:action,type:'grid',flatten:true,column_min_width:'150px',schema:fields};
    };
    const actionFields=[
      ...(this._config.show_complete !== false && this._config.complete_control==='button' ? [actionGroup('complete','Complete task')] : []),
      ...(this._config.show_postpone !== false ? [actionGroup('postpone','Skip occurrence')] : []),
      ...(this._config.show_due_date !== false ? [actionGroup('due_date','Change due date')] : []),
      ...(this._config.show_reassign !== false ? [actionGroup('reassign','Reassign task')] : []),
      ...(this._config.show_complete_as ? [actionGroup('complete_as','Complete as')] : [])
    ];
    const schema=[
      {...group('basics','Basics',[
      {name:'entity',required:true,selector:{entity:{include_entities:entities,filter:{domain:'todo'}}}},
      ...(owner === undefined ? [{...select('user_id',userOptions),required:true,disabled:!members.length}] : []),
      ...(hasPending && !this._config.anyone_only && selectedUser(this._hass.states[this._config.entity], this._config.user_id) !== USER_SCOPE_ALL && selectedUser(this._hass.states[this._config.entity], this._config.user_id) !== USER_SCOPE_ANYONE ? [{name:'include_anyone',selector:{boolean:{}}}] : []),
      {name:'title',selector:{text:{}}},
      select('task_view',[['both','Pending and completed'],['pending','Pending tasks only'],['completed','Completed tasks only']])
      ])},
      {...group('filters','Task filters',[
      ...labelFields,
      ...(hasPending || matchesCompleted ? [
      {name:'display_filters',title:hasPending ? 'Pending task dates' : 'Original due dates',selector:{select:{mode:'dropdown',multiple:true,options:[{value:'overdue',label:'Overdue'},{value:'today',label:'Today'},{value:'future',label:'Future'},{value:'undated',label:'Without a due date'}]}}},
      ...(filters.includes('future') ? [{name:'upcoming_days',selector:{number:{min:0,max:365,step:1,mode:'box',unit_of_measurement:'days'}}}] : [])
      ] : []),
      ...(hasPending ? [select('sort_by',[['due_date','Due date — earliest first'],['priority','Priority — highest first'],['name','Name — A–Z']])] : [])
      ])},
      ...(hasCompleted ? [group('completed_options','Completed tasks',[
        {name:'completed_days',selector:{number:{min:1,max:7,step:1,mode:'box',unit_of_measurement:'days'}}},
        select('completed_filter',[[COMPLETED_FILTER_ALL,'All completions in the period'],['matching','Match task date filter']]),
        {name:'completed_limit',selector:{number:{min:0,max:500,step:1,mode:'box'}}}
      ])] : []),
      ...(hasPending ? [group('display_options','Task details',[
      ...(selectedUser(this._hass.states[this._config.entity], this._config.user_id) !== USER_SCOPE_ALL && this._config.include_anyone || this._config.user_id === USER_SCOPE_ALL && !this._hass.states[this._config.entity]?.attributes.donetick_user_id && members.length > 1 ? [{name:'show_assignee',selector:{boolean:{}}}] : []),
      select('due_display',[['date','Date and time'],['relative','Relative — Tomorrow, In 3 days, Next week'],['both','Relative and date/time']]),
      ...['show_labels',...(this._config.show_labels ? ['use_label_colors'] : []),'show_points','show_recurrence'].map(name=>({name,selector:{boolean:{}}}))
      ])] : []),
      ...(hasPending ? [group('actions_options','Available actions',[
        {name:'show_complete',selector:{boolean:{}}},
        ...(this._config.show_complete !== false ? [select('credit_completion',creditCompletionOptions)] : []),
        ...['show_complete_as'].map(name=>({name,selector:{boolean:{}}})),
        ...(this._config.show_complete_as || (this._config.show_complete !== false && this._config.credit_completion==='choose')
          ? [select('complete_as_picker',[['chips','Chips — one tap completes'],['dropdown','Dropdown — choose, then confirm']])] : []),
        ...['show_postpone','show_due_date','show_reassign'].map(name=>({name,selector:{boolean:{}}})),
        ...(this._config.show_complete !== false || this._config.show_complete_as ? ['optimistic_completion','completion_strikethrough'].map(name=>({name,selector:{boolean:{}}})) : []),
        ...(this._config.show_reassign !== false ? [{name:'allow_any_assignee',selector:{boolean:{}}}] : [])
      ])] : []),
      group('appearance','Appearance',[
        {name:'use_profile_picture',selector:{boolean:{}}},
        ...(this._config.use_profile_picture !== false ? [{name:'profile_picture_only',selector:{boolean:{}}}] : []),
        ...(hasPending ? [
        select('appearance_preset',[['todo','HA todo — compact icons'],['labeled','Icons with labels'],['outlined','Outlined buttons'],['filled','Filled buttons'],['custom','Custom style']]),
        select('row_spacing',[['auto','Auto — extra space for labels'],['compact','Compact'],['comfortable','Comfortable']]),
        ...(this._config.show_complete !== false ? [select('complete_control',[['checkbox','Checkbox on the left'],['initials','Initials circle on the left'],['button','Button on the right']])] : []),
        select('button_content',[['icon','Icons only'],['icon_and_label','Icons and labels'],['label','Labels only']]),
        select('button_style',[['text','Flat — HA style'],['outlined','Outlined'],['filled','Filled']]),
        select('button_size',[['compact','Compact — 44 px'],['normal','Standard — 48 px'],['large','Large — 52 px']]),
        select('button_shape',[['rounded','Rounded'],['pill','Pill'],['square','Square']]),
        ...actionFields
        ] : []),
      ]),
    ];
    const signature=JSON.stringify(schema);
    if (signature!==this._schemaSignature) {
      this._schemaSignature=signature;
      this._form.schema=schema;
      this.scheduleLayoutRefresh();
    }
    const formData={...EDITOR_DEFAULTS,...this._config,display_filters:filters,labels:taskLabels(this._config.labels),exclude_labels:taskLabels(this._config.exclude_labels),user_id:this._config.user_id === USER_SCOPE_ANYONE ? USER_SCOPE_ANYONE : String(owner ?? this._config.user_id ?? USER_SCOPE_ALL),appearance_preset:this.preset()};
    const dataSignature=JSON.stringify(formData);
    if (this._form.hass !== this._hass) this._form.hass=this._hass;
    if (dataSignature !== this._formDataSignature) {
      this._formDataSignature=dataSignature;this._formData=formData;this._form.data=formData;
    }
  }
}
if (!customElements.get('donetick-user-todo-card')) customElements.define('donetick-user-todo-card', DonetickUserTodoCard);
if (!customElements.get('donetick-user-todo-editor')) customElements.define('donetick-user-todo-editor', DonetickUserTodoEditor);
window.customCards = window.customCards || [];
if (!window.customCards.some(card => card.type === 'donetick-user-todo-card')) window.customCards.push({type: 'donetick-user-todo-card', name: 'Donetick User Tasks', description: 'Tasks for one user with Complete and Postpone controls'});
