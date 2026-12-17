export const CARD_FRAME_STYLES = `
  ha-card { padding: 12px; } h2 { margin: 0 0 8px; font-size: 20px; font-weight: 500; }
  .row { position:relative; display: flex; align-items: center; gap: 8px; padding: 2px 0; }
  .actions { display:flex; align-items:center; gap:4px; flex-shrink:0; }
  .task-points { display:inline-flex; align-items:center; gap:3px; flex-shrink:0; padding:0 5px; border-radius:10px; background:var(--secondary-background-color); color:var(--secondary-text-color); font-size:11px; line-height:18px; }
  .task-points ha-icon { --mdc-icon-size:12px; }
  button { cursor: pointer; border: 1px solid var(--divider-color); border-radius: 8px; padding: 9px 11px; background: var(--card-background-color); color: var(--primary-color); font: inherit; font-size: 13px; }
  button:disabled, input:disabled { opacity: .5; cursor: default; }
  .profile-photo { display:inline-block; flex-shrink:0; width:20px; height:20px; border-radius:50%; object-fit:cover; vertical-align:middle; }
  button { display:inline-flex; justify-content:center; align-items:center; gap:6px; box-sizing:border-box; min-width:44px; min-height:44px; } ha-icon { --mdc-icon-size:20px; display:inline-flex; align-items:center; justify-content:center; width:var(--mdc-icon-size); height:var(--mdc-icon-size); line-height:0; vertical-align:middle; }
  [data-style="text"] button { border-color:transparent; background:transparent; }
  [data-style="filled"] button { color:var(--text-primary-color); background:var(--primary-color); border-color:transparent; }
  [data-size="compact"] button { padding:5px 8px; font-size:12px; } [data-size="normal"] button { min-width:48px; min-height:48px; } [data-size="large"] button { min-width:52px; min-height:52px; padding:12px 16px; font-size:15px; }
  [data-shape="pill"] button { border-radius:24px; } [data-shape="square"] button { border-radius:0; }
  .error { color: var(--error-color); } .empty { color: var(--secondary-text-color); }
  button:focus-visible { outline:2px solid var(--primary-color); }
`;

export const MEMBER_BUTTON_STYLES = `
  .panel-members { display:flex; flex-wrap:wrap; align-items:center; gap:6px; flex-basis:100%; }
  .panel-members button { justify-content:flex-start; max-width:100%; gap:8px; font-weight:500; line-height:1.25; text-align:start; }
  .panel-members button span { min-width:0; overflow-wrap:anywhere; }
  .panel-members .profile-photo { width:24px; height:24px; }
  [data-style="text"] .panel-members button { background:var(--secondary-background-color); color:var(--primary-text-color); }
  @media (hover:hover) {
    .panel-members button:hover:enabled { box-shadow:inset 0 0 0 2px var(--divider-color); }
  }
`;

export function pointsBadge(points, title) {
  const label = `${points} ${Number(points) === 1 ? 'point' : 'points'}`;
  const badge = document.createElement('span');
  badge.className = 'task-points';
  badge.title = `${title}: ${label}`;
  badge.setAttribute('aria-label', label);
  const icon = document.createElement('ha-icon');
  icon.setAttribute('icon', 'mdi:star-outline');
  icon.setAttribute('aria-hidden', 'true');
  badge.append(icon, String(points));
  return badge;
}

const UNICODE_LETTER_PATTERN = /\p{L}/u;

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

export function addMemberPhoto(target, hass, entryId, member, replace = false) {
  if (!member?.image) return;
  cachedProfilePhoto(hass, entryId, member).then(source => {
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
}
