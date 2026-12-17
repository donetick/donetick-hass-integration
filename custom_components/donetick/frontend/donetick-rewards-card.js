import {
  CARD_FRAME_STYLES, MEMBER_BUTTON_STYLES, addMemberPhoto, memberInitials, pointsBadge,
} from './donetick-card-ui.js';

// HA installs its custom-element registry before starting the application.
await customElements.whenDefined('home-assistant');

const HTML_ESCAPE_PATTERN = /[&<>"']/g;

const CLAIMANT_FIELDS = ['user_id', 'username', 'ha_user'];

function rewardStates(states) {
  return states.filter(state => state.entity_id.startsWith('sensor.') &&
    state.attributes?.reward_id != null && Number.isInteger(Number(state.attributes.reward_id)) &&
    state.attributes?.description !== undefined);
}

function claimantChoices(states, entry) {
  const members = new Map();
  const accounts = new Map();
  for (const state of states) {
    if (!entry || !state.entity_id.startsWith('todo.') || state.attributes?.config_entry_id !== entry) continue;
    for (const member of state.attributes.circle_members || []) {
      if (member.is_active !== false) members.set(Number(member.user_id), member);
    }
    for (const account of state.attributes.donetick_mapped_ha_users || []) {
      accounts.set(account.user_id, account);
    }
  }
  const memberChoices = [...members].map(([userId, member]) => ({
    value: member.username ? `username/${member.username}` : `user_id/${userId}`,
    userId,
    member,
    name: member.display_name || member.username || `User ${userId}`,
    label: member.username ? `${member.display_name || member.username} (@${member.username})` : `User ${userId}`,
  })).sort((left, right) => left.label.localeCompare(right.label));
  const mapped = new Map();
  const accountIds = new Map();
  const sortedAccounts = [...accounts.values()].sort((left, right) =>
    left.name.localeCompare(right.name) || left.user_id.localeCompare(right.user_id));
  for (const account of sortedAccounts) {
    const userId = Number(account.donetick_user_id);
    const member = members.get(userId);
    if (!member) continue;
    const value = `ha_user/${account.user_id}`;
    accountIds.set(value, userId);
    if (mapped.has(userId)) continue;
    const name = member.display_name || member.username || `User ${userId}`;
    mapped.set(userId, {
      value, userId, member, name,
      accountName: account.name,
      label: `${account.name} (Home Assistant) → ${name}`,
    });
  }
  const choices = [...mapped.values(), ...memberChoices.filter(choice => !mapped.has(choice.userId))];
  const byValue = new Map(choices.map(choice => [choice.value, choice]));
  for (const choice of memberChoices) {
    const display = mapped.get(choice.userId) || choice;
    byValue.set(choice.value, display);
    byValue.set(`user_id/${choice.userId}`, display);
  }
  for (const [value, userId] of accountIds) byValue.set(value, mapped.get(userId));
  return { choices, byValue };
}

function configuredClaimant(config) {
  const fields = CLAIMANT_FIELDS.filter(field => config[field] != null && config[field] !== '');
  return fields.length === 1 ? `${fields[0]}/${config[fields[0]]}` : '';
}

function claimantData(selection) {
  if (!selection) return {};
  const separator = selection.indexOf('/');
  const field = selection.slice(0, separator);
  const value = selection.slice(separator + 1);
  return { [field]: field === 'user_id' ? Number(value) : value };
}

class DonetickRewardsCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._requested = new Set();
    this._pending = new Set();
    this._errors = new Map();
  }

  setConfig(config) {
    this.config = config;
    this._selection = undefined;
    this._pickerOpen = false;
    this.render();
  }
  set hass(hass) { this._hass = hass; this.render(); }
  getCardSize() { return 3; }

  render() {
    if (!this._hass || !this.config) return;

    const states = Object.values(this._hass.states);
    const allRewards = rewardStates(states);
    const entries = [...new Set(allRewards.map(state => state.attributes.config_entry_id).filter(Boolean))];
    const entry = this.config.config_entry_id || this.config.entry_id || (entries.length === 1 ? entries[0] : undefined);
    const rewards = allRewards.filter(state => !entry || state.attributes.config_entry_id === entry);
    const savedClaimant = configuredClaimant(this.config);
    const showPicker = this.config.show_claimant_picker ?? !savedClaimant;
    const selection = showPicker ? this._selection ?? savedClaimant : savedClaimant;
    const claimant = claimantData(selection);
    const { choices, byValue } = claimantChoices(states, entry);
    const selected = byValue.get(selection);
    const validId = Number.isInteger(claimant.user_id) && claimant.user_id > 0;
    const ready = Boolean(selection && (claimant.user_id === undefined ? entry : validId));
    const userId = selected?.userId ?? claimant.user_id;
    const claimantName = selected?.accountName || selected?.name ||
      (validId ? `User ${userId}` : claimant.username || claimant.ha_user);
    const claimantLabel = selected?.accountName && selected.accountName !== selected.name
      ? `${claimantName} · ${selected.name}` : claimantName;
    const mappedNames = new Set(choices.filter(choice => choice.accountName)
      .map(choice => choice.accountName.toLocaleLowerCase()));
    const balance = userId === undefined ? undefined : states.find(state =>
      state.entity_id.startsWith('number.') &&
      (!entry || state.attributes?.config_entry_id === entry) &&
      Number(state.attributes?.donetick_user_id) === userId);
    const members = choices.map(choice => choice.member);
    const activeElement = this.isConnected ? this.shadowRoot.activeElement : null;
    activeElement?.blur();
    const avatar = choice => {
      const member = choice?.member;
      const initials = memberInitials(member, members, this._hass.locale?.language);
      return `<span class="member-avatar" aria-hidden="true">${initials ?
        this.escape(initials) : '<ha-icon icon="mdi:account-outline"></ha-icon>'}</span>`;
    };

    this.shadowRoot.innerHTML = `<style>
      ${CARD_FRAME_STYLES}
      ${MEMBER_BUTTON_STYLES}
      .claimant-bar { display:flex; align-items:center; flex-wrap:wrap; gap:4px 12px; margin-block-end:6px; min-width:0; }
      .claimant-control, .claimant-identity { display:inline-flex; align-items:center; gap:8px; max-width:100%; min-width:0; text-align:start; }
      .claimant-control { justify-content:flex-start; font-weight:500; color:var(--primary-text-color); }
      .claimant-identity { min-height:44px; padding-inline:4px; }
      .claimant-name, .name { overflow-wrap:anywhere; }
      .claimant-control > ha-icon { --mdc-icon-size:16px; flex-shrink:0; color:var(--secondary-text-color); }
      .member-avatar { width:24px; height:24px; flex-shrink:0; box-sizing:border-box; display:grid; place-items:center; border-radius:50%; overflow:hidden; background:var(--secondary-background-color); color:var(--primary-color); font-size:11px; font-weight:600; }
      .member-avatar > ha-icon { --mdc-icon-size:16px; }
      .member-avatar .profile-photo { width:100%; height:100%; }
      .balance { margin-inline-start:auto; display:flex; align-items:center; gap:4px; color:var(--secondary-text-color); font-size:11px; }
      .picker { margin:2px 0 10px; }
      .picker .member-label { display:flex; flex-direction:column; }
      .picker .account { color:var(--secondary-text-color); font-size:11px; font-weight:400; }
      .picker button[aria-pressed="true"], .claimant-control[aria-expanded="true"] { box-shadow:inset 0 0 0 1px var(--primary-color); }
      .rewards { border-top:1px solid var(--divider-color); padding-block-start:4px; }
      .reward { flex:1; min-width:0; min-height:44px; display:flex; flex-direction:column; justify-content:center; gap:2px; }
      .name { display:flex; align-items:center; flex-wrap:wrap; gap:4px; line-height:20px; font-weight:500; }
      .description { margin:0; color:var(--secondary-text-color); font-size:12px; line-height:16px; overflow-wrap:anywhere; }
      .request ha-icon { --mdc-icon-size:16px; }
      .request:hover:enabled, .claimant-control:hover:enabled { background:var(--secondary-background-color); }
      .request-result { margin-inline-start:8px; }
      .error { margin:0 0 8px; font-size:12px; }
    </style>
    <ha-card data-style="text" data-size="compact">
      <h2>${this.escape(this.config.title || 'Donetick rewards')}</h2>
      ${showPicker && entry || claimantName ? `<div class="claimant-bar">
        ${showPicker && entry ? `<button type="button" class="claimant-control" data-claimant-toggle
          aria-expanded="${Boolean(this._pickerOpen)}" aria-controls="claimant-options"
          aria-label="${this.escape(claimantLabel ? `Change claimant: ${claimantLabel}` : 'Choose claimant')}">
          ${avatar(selected)}<span class="claimant-name">${this.escape(claimantLabel || 'Choose claimant')}</span>
          <ha-icon icon="${this._pickerOpen ? 'mdi:chevron-up' : 'mdi:chevron-down'}" aria-hidden="true"></ha-icon>
        </button>` : `<span class="claimant-identity" aria-label="Claimant: ${this.escape(claimantLabel)}">${avatar(selected)}
          <span class="claimant-name">${this.escape(claimantLabel)}</span></span>`}
        ${balance && Number.isFinite(Number(balance.state)) ? `<span class="balance">Available <span data-points-balance="${this.escape(balance.state)}"></span></span>` : ''}
      </div>` : ''}
      ${showPicker && entry ? `<div id="claimant-options" class="picker" ${this._pickerOpen ? '' : 'hidden'}>
        ${choices.length ? `<div class="panel-members" role="group" aria-label="Claimant">
          ${choices.map(choice => `<button type="button" class="profile-identity" data-member-choice="${this.escape(choice.value)}"
            aria-pressed="${choice.value === selected?.value}" aria-label="${this.escape(choice.label)}">
            ${avatar(choice)}
            <span class="member-label"><span class="profile-name">${this.escape(choice.accountName || choice.name)}</span>
              ${choice.accountName ? `<span class="account">Home Assistant${choice.accountName === choice.name ?
                '' : ` · ${this.escape(choice.name)}`}</span>` :
                mappedNames.has(choice.name.toLocaleLowerCase()) ? '<span class="account">Donetick</span>' : ''}
            </span>
          </button>`).join('')}
        </div>` : '<p class="empty">No active circle members found.</p>'}
      </div>` : ''}
      ${!entry && entries.length > 1 && (showPicker || !validId) ?
        '<p class="empty">Choose the Donetick integration in the card settings.</p>' : ''}
      ${!showPicker && !savedClaimant ? '<p class="empty">Choose a claimant in the card settings.</p>' : ''}
      <div class="rewards">${rewards.length ? rewards.map(state => {
        const rewardId = Number(state.attributes.reward_id);
        const configEntryId = state.attributes.config_entry_id || entry;
        const key = JSON.stringify([configEntryId, userId ?? selection, rewardId]);
        const requested = this._requested.has(key);
        const pending = this._pending.has(key);
        const error = this._errors.get(key);
        const name = state.attributes.friendly_name || state.entity_id;
        const description = state.attributes.description || '';
        const points = state.state;
        return `<section class="row">
          <div class="reward"><span class="name">${this.escape(name)}
            ${Number.isFinite(Number(points)) ? `<span data-reward-points="${this.escape(points)}"></span>` : ''}
          </span>${description ? `<p class="description">${this.escape(description)}</p>` : ''}</div>
          <div class="actions"><button type="button" class="request" data-key="${this.escape(key)}" data-reward="${rewardId}" data-entry="${this.escape(configEntryId || '')}"
            title="${this.escape(`${requested ? 'Requested' : 'Request'}: ${name}`)}" ${requested || pending || !ready ? 'disabled' : ''}>
            <ha-icon icon="${requested ? 'mdi:check' : 'mdi:gift-outline'}" aria-hidden="true"></ha-icon>
            <span>${requested ? 'Requested' : pending ? 'Requesting…' : error ? 'Retry' : 'Request'}</span>
          </button></div>
        </section>
        ${error ? `<p class="error request-result" role="alert">${this.escape(error)}</p>` : ''}`;
      }).join('') : '<p class="empty">No active rewards found. Check the Donetick connection and API token permissions.</p>'}</div>
    </ha-card>`;

    for (const placeholder of this.shadowRoot.querySelectorAll('[data-reward-points]')) {
      placeholder.replaceWith(pointsBadge(placeholder.dataset.rewardPoints, 'Reward cost'));
    }
    const balanceBadge = this.shadowRoot.querySelector('[data-points-balance]');
    if (balanceBadge) balanceBadge.append(pointsBadge(balanceBadge.dataset.pointsBalance, 'Available balance'));
    const avatarTarget = this.shadowRoot.querySelector('.claimant-bar .member-avatar');
    if (avatarTarget) addMemberPhoto(avatarTarget, this._hass, entry, selected?.member, true);
    const closePicker = () => {
      this._pickerOpen = false;
      this.render();
      this.shadowRoot.querySelector('[data-claimant-toggle]')?.focus();
    };
    this.shadowRoot.querySelector('[data-claimant-toggle]')?.addEventListener('click', () => {
      if (this._pickerOpen) { closePicker(); return; }
      this._pickerOpen = true;
      this.render();
      const options = this.shadowRoot.querySelector('#claimant-options');
      (options.querySelector('[aria-pressed="true"]') || options.querySelector('button'))?.focus();
    });
    this.shadowRoot.querySelector('#claimant-options')?.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.stopPropagation(); closePicker(); }
    });
    if (activeElement?.hasAttribute('data-claimant-toggle')) {
      this.shadowRoot.querySelector('[data-claimant-toggle]')?.focus();
    }
    for (const option of this.shadowRoot.querySelectorAll('[data-member-choice]')) {
      const choice = choices.find(item => item.value === option.dataset.memberChoice);
      if (this._pickerOpen) {
        addMemberPhoto(option.querySelector('.member-avatar'), this._hass, entry, choice.member, true);
        if (activeElement?.dataset.memberChoice === choice.value) option.focus();
      }
      option.addEventListener('click', () => {
        this._selection = choice.value;
        closePicker();
      });
    }
    this.shadowRoot.querySelectorAll('button[data-reward]').forEach(button => button.addEventListener('click', async () => {
      const key = button.dataset.key;
      const serviceData = { reward_id: Number(button.dataset.reward), ...claimant };
      if (button.dataset.entry) serviceData.config_entry_id = button.dataset.entry;
      this._pending.add(key);
      this._errors.delete(key);
      this.render();
      try {
        await this._hass.callService('donetick', 'redeem_reward', serviceData);
        this._requested.add(key);
      } catch (error) {
        this._errors.set(key, error?.message || 'Could not request reward');
      } finally {
        this._pending.delete(key);
        this.render();
      }
    }));
  }

  escape(value) {
    return String(value).replace(HTML_ESCAPE_PATTERN, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
  }

  static getConfigElement() { return document.createElement('donetick-rewards-card-editor'); }
  static getStubConfig() { return {}; }
}

class DonetickRewardsCardEditor extends HTMLElement {
  setConfig(config) { this.config = { ...config }; this.render(); }
  set hass(hass) { this._hass = hass; this.render(); }

  render() {
    if (!this._hass || !this.config) return;
    const states = Object.values(this._hass.states);
    const entryIds = [...new Set(rewardStates(states).map(state => state.attributes.config_entry_id).filter(Boolean))];
    const selectedEntry = this.config.config_entry_id || this.config.entry_id || (entryIds.length === 1 ? entryIds[0] : '');
    this._selectedEntry = selectedEntry;
    const selectedClaimant = configuredClaimant(this.config);
    const { choices, byValue } = claimantChoices(states, selectedEntry);
    const visibleClaimant = byValue.get(selectedClaimant)?.value || selectedClaimant;
    this._visibleClaimant = visibleClaimant;
    const userOptions = choices.map(({value, label}) => ({value, label}));
    if (visibleClaimant && !byValue.has(selectedClaimant)) {
      userOptions.unshift({value: visibleClaimant, label: visibleClaimant});
    }
    this._schema = [
      { name: 'title', selector: { text: {} } },
      { name: 'config_entry_id', required: entryIds.length > 1, selector: { select: { mode: 'dropdown', options: entryIds.map(id => ({ value: id, label: id })) } } },
      { name: 'claimant', selector: { select: { mode: 'dropdown', options: userOptions } } },
      { name: 'show_claimant_picker', selector: { boolean: {} } },
    ];
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    if (!this._form) {
      this.shadowRoot.innerHTML = '<style>:host{display:block}ha-form{display:block}</style><ha-form></ha-form>';
      this._form = this.shadowRoot.querySelector('ha-form');
      this._form.computeLabel = schema => ({
        title: 'Card title', config_entry_id: 'Donetick integration',
        claimant: 'Default claimant', show_claimant_picker: 'Choose the claimant on the card',
      }[schema.name] || schema.name);
      this._form.computeHelper = schema => ({
        config_entry_id: 'Choose the Donetick circle shown on this card.',
        claimant: 'Mapped Home Assistant users appear first, followed by unmapped Donetick members.',
        show_claimant_picker: 'Let users select whose points to use before requesting a reward.',
      }[schema.name]);
      this._form.addEventListener('value-changed', event => {
        event.stopPropagation();
        const values = event.detail.value || {};
        const updated = { ...this.config };
        const entryChanged = (values.config_entry_id || '') !== this._selectedEntry;
        for (const key of ['title', 'config_entry_id', 'show_claimant_picker']) {
          const value = values[key];
          if (value === '' || value === undefined || value === null) delete updated[key];
          else updated[key] = value;
        }
        if (entryChanged) delete updated.entry_id;
        const claimant = values.claimant || '';
        if (entryChanged || claimant !== this._visibleClaimant) {
          for (const field of CLAIMANT_FIELDS) delete updated[field];
          if (!entryChanged) Object.assign(updated, claimantData(claimant));
        }
        if (JSON.stringify(updated) !== JSON.stringify(this.config)) {
          this.config = updated;
          this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: updated }, bubbles: true, composed: true }));
        }
      });
    }
    const schemaSignature = JSON.stringify(this._schema);
    if (this._schemaSignature !== schemaSignature) {
      this._schemaSignature = schemaSignature;
      this._form.schema = this._schema;
    }
    if (this._form.hass !== this._hass) this._form.hass = this._hass;
    const formData = {
      title: this.config.title || '',
      config_entry_id: selectedEntry,
      claimant: visibleClaimant,
      show_claimant_picker: this.config.show_claimant_picker ?? !selectedClaimant,
    };
    const dataSignature = JSON.stringify(formData);
    if (this._dataSignature !== dataSignature) {
      this._dataSignature = dataSignature;
      this._form.data = formData;
    }
  }

}

if (!customElements.get('donetick-rewards-card')) customElements.define('donetick-rewards-card', DonetickRewardsCard);
if (!customElements.get('donetick-rewards-card-editor')) customElements.define('donetick-rewards-card-editor', DonetickRewardsCardEditor);
window.customCards = window.customCards || [];
if (!window.customCards.some(card => card.type === 'donetick-rewards-card')) {
  window.customCards.push({ type: 'donetick-rewards-card', name: 'Donetick Rewards', description: 'Browse and request Donetick rewards' });
}
