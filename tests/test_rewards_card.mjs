import assert from 'node:assert/strict';

const { Window } = await import(process.env.DOM_TEST_MODULE || 'happy-dom');
const window = new Window();
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  customElements: window.customElements,
  CustomEvent: window.CustomEvent,
});
customElements.define('home-assistant', class extends HTMLElement {});
await import('../custom_components/donetick/frontend/donetick-rewards-card.js');

const state = (entity_id, attributes) => ({ entity_id, attributes, state: '1' });
const states = {
  reward: state('sensor.reward', { config_entry_id: 'entry', reward_id: 8, description: '' }),
  otherReward: state('sensor.other', { config_entry_id: 'other', reward_id: 9, description: '' }),
  todo: state('todo.circle', {
    config_entry_id: 'entry',
    circle_members: [
      { user_id: 7, username: 'alice', display_name: 'Alice' },
      { user_id: 8, username: 'bob', display_name: 'Bob' },
      { user_id: 9, username: 'inactive', is_active: false },
    ],
    donetick_mapped_ha_users: [
      { user_id: 'ha-alice-secondary', name: 'Secondary Alice account', donetick_user_id: 7 },
      { user_id: 'ha-alice', name: 'Alice HA', donetick_user_id: 7 },
      { user_id: 'ha-inactive', name: 'Inactive', donetick_user_id: 9 },
    ],
  }),
  otherTodo: state('todo.other', {
    config_entry_id: 'other',
    circle_members: [{ user_id: 7, username: 'other-user' }],
  }),
};

try {
  const calls = [];
  let rejectRequest;
  const hass = {
    states,
    callService: (...args) => {
      calls.push(args);
      if (calls.length === 1) return new Promise((resolve, reject) => { rejectRequest = reject; });
      return Promise.resolve();
    },
  };
  const card = document.createElement('donetick-rewards-card');
  card.setConfig({ config_entry_id: 'entry', show_claimant_picker: true });
  card.hass = hass;
  document.body.append(card);
  const button = () => card.shadowRoot.querySelector('button[data-reward="8"]');
  const picker = () => card.shadowRoot.querySelector('#claimant-options');
  const toggle = () => card.shadowRoot.querySelector('[data-claimant-toggle]');
  assert.equal(button().disabled, true);
  assert.equal(picker().hidden, true);
  assert.deepEqual([...picker().querySelectorAll('[data-member-choice]')].map(option => option.dataset.memberChoice),
    ['ha_user/ha-alice', 'username/bob']);
  assert.equal(picker().querySelector('.profile-name').textContent, 'Alice HA');

  const unmapped = document.createElement('donetick-rewards-card');
  unmapped.setConfig({ config_entry_id: 'other', show_claimant_picker: true });
  unmapped.hass = hass;
  assert.deepEqual([...unmapped.shadowRoot.querySelectorAll('[data-member-choice]')].map(option => option.dataset.memberChoice),
    ['username/other-user']);
  assert.equal(card.shadowRoot.querySelector('.name .task-points').title, 'Reward cost: 1 point');

  function choose(value) {
    toggle().click();
    assert.equal(picker().hidden, false);
    picker().querySelector(`[data-member-choice="${value}"]`).click();
    assert.equal(picker().hidden, true);
    assert.equal(card.shadowRoot.activeElement, toggle());
  }
  choose('username/bob');
  button().click();
  assert.deepEqual(calls[0], ['donetick', 'redeem_reward', { reward_id: 8, username: 'bob', config_entry_id: 'entry' }]);
  card.hass = hass;
  assert.equal(button().disabled, true);
  rejectRequest(new Error('Not enough points to redeem this reward'));
  await Promise.resolve();
  assert.match(card.shadowRoot.querySelector('[role="alert"]').textContent, /Not enough points/);
  assert.equal(button().disabled, false);

  choose('ha_user/ha-alice');
  assert.equal(card.shadowRoot.querySelector('[role="alert"]'), null);
  button().click();
  await Promise.resolve();
  assert.deepEqual(calls[1], ['donetick', 'redeem_reward', { reward_id: 8, ha_user: 'ha-alice', config_entry_id: 'entry' }]);
  assert.equal(picker().querySelector('[aria-pressed="true"]').dataset.memberChoice, 'ha_user/ha-alice');
  assert.equal(button().textContent.trim(), 'Requested');

  const legacy = document.createElement('donetick-rewards-card');
  legacy.setConfig({ config_entry_id: 'entry', user_id: 7 });
  legacy.hass = hass;
  assert.equal(legacy.shadowRoot.querySelector('[data-claimant-toggle]'), null);
  legacy.shadowRoot.querySelector('button[data-reward="8"]').click();
  await Promise.resolve();
  assert.deepEqual(calls[2], ['donetick', 'redeem_reward', { reward_id: 8, user_id: 7, config_entry_id: 'entry' }]);

  const editor = document.createElement('donetick-rewards-card-editor');
  editor.setConfig({ config_entry_id: 'entry', user_id: 7 });
  editor.hass = hass;
  const form = editor.shadowRoot.querySelector('ha-form');
  let saved;
  editor.addEventListener('config-changed', event => { saved = event.detail.config; });
  assert.equal(form.data.claimant, 'ha_user/ha-alice');
  assert.deepEqual(form.schema.find(field => field.name === 'claimant').selector.select.options.map(option => option.value),
    ['ha_user/ha-alice', 'username/bob']);
  const edit = changes => form.dispatchEvent(new CustomEvent('value-changed', {
    detail: { value: { ...form.data, ...changes } },
  }));
  edit({ show_claimant_picker: true });
  assert.deepEqual(saved, { config_entry_id: 'entry', user_id: 7, show_claimant_picker: true });
  editor.setConfig(saved);
  edit({ claimant: 'username/bob' });
  assert.deepEqual(saved, { config_entry_id: 'entry', username: 'bob', show_claimant_picker: true });
  editor.setConfig(saved);
  edit({ claimant: 'ha_user/ha-alice' });
  assert.deepEqual(saved, { config_entry_id: 'entry', ha_user: 'ha-alice', show_claimant_picker: true });
  editor.setConfig(saved);
  form.dispatchEvent(new CustomEvent('value-changed', {
    detail: { value: { ...form.data, config_entry_id: 'other' } },
  }));
  assert.deepEqual(saved, { config_entry_id: 'other', show_claimant_picker: true });
} finally {
  await window.happyDOM.close();
}
