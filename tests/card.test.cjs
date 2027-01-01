const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

class Element {
  constructor(tag = '') {
    this.localName = tag;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.listeners = {};
  }
  set innerHTML(value) {
    this.html = value;
    this.children = [];
    if (value.includes('data-role="value-arc"')) {
      const arc = new Element('circle');
      arc.dataset.role = 'value-arc';
      this.children.push(arc);
      for (const role of ['target-tick', 'low-alarm-tick', 'high-alarm-tick']) {
        const tick = new Element('line');
        tick.dataset.role = role;
        this.children.push(tick);
      }
    }
  }
  get innerHTML() { return this.html || ''; }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  appendChild(child) { this.children.push(child); return child; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  dispatchEvent(event) {
    this.lastEvent = event;
    this.listeners[event.type]?.(event);
  }
  focus() {}
  select() {}
  blur() { this.dispatchEvent({ type: 'blur' }); }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const found = child.find(predicate);
      if (found) return found;
    }
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  querySelectorAll(selector) {
    const found = [];
    const matches = (node) => selector === '[data-channel]'
      ? node.dataset.channel !== undefined
      : selector.startsWith('[data-role=')
        ? node.dataset.role === selector.slice(12, -2)
        : node.localName === selector;
    const visit = (node) => {
      if (matches(node)) found.push(node);
      node.children.forEach(visit);
    };
    this.children.forEach(visit);
    return found;
  }
}

const registry = new Map();
const alerts = [];
const context = vm.createContext({
  HTMLElement: Element,
  document: { createElement: (tag) => {
    const Class = registry.get(tag);
    const element = Class ? new Class() : new Element(tag);
    element.localName = tag;
    return element;
  } },
  customElements: {
    define: (tag, Class) => registry.set(tag, Class),
    get: (tag) => registry.get(tag),
  },
  window: {},
  alert: (message) => alerts.push(message),
  CustomEvent: class { constructor(type, options) { Object.assign(this, { type }, options); } },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'thermoworks-card.js'), 'utf8'), context);
const Card = registry.get('thermoworks-card');
const Editor = registry.get('thermoworks-card-editor');
const plain = (value) => JSON.parse(JSON.stringify(value));

function fixture() {
  const measurement = (friendly_name, unit, state, extra = {}) => ({ state, attributes: {
    friendly_name, device_class: 'temperature', state_class: 'measurement',
    unit_of_measurement: unit, channel_id: 'synthetic', probe_failed: false,
    enabled: true, last_telemetry_saved: '2026-01-01T01:00:00Z', ...extra,
  } });
  const f = '°F', c = '°C';
  const states = {
    'sensor.example_ch_1_temperature': measurement('Grate', f, '225'),
    'sensor.renamed_brisket': measurement('Brisket', c, '96'),
    'sensor.example_ch_2_temperature': { state: 'unavailable', attributes: { friendly_name: 'Pork', device_class: 'temperature', unit_of_measurement: f } },
    'sensor.example_ch_1_high_alarm_threshold': { state: '250', attributes: { friendly_name: 'High Alarm Threshold', device_class: 'temperature', unit_of_measurement: f, enabled: true, alarming: false } },
    'sensor.example_ch_1_low_alarm_threshold': { state: '180', attributes: { friendly_name: 'Low Alarm Threshold', device_class: 'temperature', unit_of_measurement: f, enabled: false, alarming: false } },
    'sensor.example_ch_1_maximum': { state: '225', attributes: { friendly_name: 'Maximum', device_class: 'temperature', unit_of_measurement: f } },
    'sensor.example_fan_set_temperature': { state: '225', attributes: { friendly_name: 'Set Temperature', device_class: 'temperature', unit_of_measurement: f } },
    'sensor.example_battery': { state: '90', attributes: { friendly_name: 'Battery', device_class: 'battery', unit_of_measurement: '%' } },
    'sensor.room': { state: '21', attributes: { friendly_name: 'Room', device_class: 'temperature', unit_of_measurement: c } },
    'sensor.other_ch_1_temperature': measurement('Unrelated', f, '80'),
    'sensor.fireboard1_smoker': { state: '225', attributes: { friendly_name: 'FireBoard Smoker', unit_of_measurement: f } },
    'input_number.grate_target': { state: '250', attributes: { unit_of_measurement: f, min: 32, max: 500 } },
    'input_number.brisket_target': { state: '95', attributes: { unit_of_measurement: c, min: 0, max: 260 } },
    'input_boolean.grate_notify': { state: 'off', attributes: {} },
  };
  const entities = {};
  for (const id of Object.keys(states).filter((id) => id.startsWith('sensor.example') || id === 'sensor.renamed_brisket')) {
    entities[id] = { platform: 'thermoworks_cloud', device_id: 'synthetic', translation_key: id.endsWith('temperature') || id === 'sensor.renamed_brisket' ? 'temperature' : undefined };
  }
  entities['sensor.example_fan_set_temperature'].translation_key = 'fan_set_temperature';
  entities['sensor.other_ch_1_temperature'] = { platform: 'unrelated' };
  const services = [], ws = [];
  return { states, entities, services, ws, callService: (...args) => { services.push(args); return Promise.resolve(); },
    callWS: async (args) => { ws.push(args); return { id: args.type.startsWith('input_number') ? 'new_target' : 'new_notify' }; } };
}

test('registers a separate card and discovers only actual ThermoWorks measurement channels', () => {
  const metadata = context.window.customCards.find((card) => card.type === 'thermoworks-card');
  assert.equal(metadata.preview, true);
  assert.match(metadata.documentationURL, /github.com\/lyonsad\/thermoworks-card/);
  assert.equal(Card.getConfigElement().localName, 'thermoworks-card-editor');
  const hass = fixture();
  assert.deepEqual(plain(Card.getStubConfig(hass, ['sensor.example_ch_1_temperature'], Object.keys(hass.states)).channels), [
    { sensor: 'sensor.renamed_brisket' },
    { sensor: 'sensor.example_ch_1_temperature' },
    { sensor: 'sensor.example_ch_2_temperature' },
  ]);
});

test('cold discovery uses measurement metadata even for renamed probe; never guesses from generic room temperatures', () => {
  const hass = fixture();
  delete hass.entities;
  delete hass.states['sensor.other_ch_1_temperature'];
  const ids = plain(Card.getStubConfig(hass).channels).map(({ sensor }) => sensor);
  assert.deepEqual(ids, ['sensor.renamed_brisket', 'sensor.example_ch_1_temperature']);
  assert.deepEqual(plain(Card.getStubConfig({ states: { 'sensor.room': hass.states['sensor.room'] } }).channels), [{ sensor: '' }]);
});

test('registry-proven unavailable channel discovered; fan and alarm thresholds excluded', () => {
  const hass = fixture();
  delete hass.states['sensor.example_ch_2_temperature'];
  const cfg = Card.getStubConfig(hass, ['sensor.example_ch_2_temperature']);
  assert(plain(cfg.channels).some((ch) => ch.sensor === 'sensor.example_ch_2_temperature'));
  assert(!plain(cfg.channels).some((ch) => /alarm|fan|maximum|battery/.test(ch.sensor)));
});

test('visual editor offers entity choices and preserves config; discover adds missing probes only', () => {
  const editor = new Editor();
  const config = { title: false, columns: 3, custom_option: 'keep', channels: [
    { sensor: 'sensor.example_ch_1_temperature', min: 32, max: 500, enabled: false, extra: 42 },
  ] };
  editor.setConfig(config);
  editor.hass = fixture();
  const choices = editor.querySelectorAll('option').map((option) => option.value);
  assert(choices.includes('sensor.example_ch_1_temperature'));
  assert(choices.includes('input_number.grate_target'));
  const targetList = editor.querySelectorAll('datalist')[1];
  const targetInput = editor.find((node) => node.localName === 'input' && node.list === targetList.id);
  targetInput.value = 'input_number.grate_target';
  targetInput.dispatchEvent({ type: 'change' });
  assert.equal(editor.lastEvent.detail.config.channels[0].target, 'input_number.grate_target');
  assert.equal(config.channels[0].target, undefined);
  assert.equal(editor.lastEvent.detail.config.channels[0].extra, 42);
  assert.equal(editor.lastEvent.detail.config.custom_option, 'keep');
  assert.equal(editor.lastEvent.detail.config.title, false);
  editor.find((node) => node.textContent === 'Discover ThermoWorks probes').dispatchEvent({ type: 'click' });
  assert.equal(editor.lastEvent.detail.config.channels.length, 3);
  assert.equal(editor.lastEvent.detail.config.channels[0].enabled, false);
  editor.find((node) => node.textContent === 'Discover ThermoWorks probes').dispatchEvent({ type: 'click' });
  assert.equal(editor.lastEvent.detail.config.channels.length, 3);
});

test('discovery replaces only empty starter row, no duplicate helpers', async () => {
  const editor = new Editor();
  const hass = fixture();
  editor.setConfig({ channels: [{ sensor: '' }] });
  editor.hass = hass;
  editor.find((node) => node.textContent === 'Discover ThermoWorks probes').dispatchEvent({ type: 'click' });
  assert.equal(editor._config.channels.length, 3);
  const channel = editor._config.channels[0];
  await editor._createInputNumberHelper(channel);
  await editor._createInputBooleanHelper(channel);
  assert.equal(channel.target, 'input_number.new_target');
  assert.equal(channel.notify, 'input_boolean.new_notify');
  assert.equal(hass.ws[0].unit_of_measurement, '°C');
});

test('render responds to state, units, unavailable, zero, disabled and failed probes', () => {
  const hass = fixture();
  const card = new Card();
  card.setConfig({ columns: 3, channels: [
    { sensor: 'sensor.example_ch_1_temperature', target: 'input_number.grate_target', notify: 'input_boolean.grate_notify' },
    { sensor: 'sensor.renamed_brisket', target: 'input_number.brisket_target' },
  ] });
  card.hass = hass;
  const grid = card.find((node) => node.style.cssText?.includes('grid-template-columns'));
  assert.match(grid.style.cssText, /repeat\(3, minmax\(0, 1fr\)\)/);
  assert.deepEqual(card.querySelectorAll('[data-role="temp"]').map((el) => el.textContent), ['225°F', '96°C']);
  card._tiles[0].querySelector('[data-role="notify-btn"]').dispatchEvent({ type: 'click' });
  assert.deepEqual(plain(hass.services[0]), ['input_boolean', 'turn_on', { entity_id: 'input_boolean.grate_notify' }]);
  const probe = hass.states['sensor.example_ch_1_temperature'];
  probe.state = '0'; card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="temp"]').textContent, '0°F');
  probe.attributes.probe_failed = true; card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="temp"]').textContent, '—');
  assert.equal(card._tiles[0].querySelector('[data-role="status"]').textContent, 'Probe failed');
  probe.attributes.probe_failed = false; probe.attributes.enabled = false; card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="status"]').textContent, 'Disabled');
  probe.attributes.enabled = true; probe.state = 'unavailable'; card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="status"]').textContent, 'No reading');
});

test('target edit calls only input_number, respects unit and range; Escape cancels', () => {
  const hass = fixture();
  const card = new Card();
  card.setConfig({ channels: [{ sensor: 'sensor.example_ch_1_temperature', target: 'input_number.grate_target' }] });
  card.hass = hass;
  const btn = card._tiles[0].querySelector('[data-role="target-btn"]');
  btn.dispatchEvent({ type: 'click', target: btn });
  let input = btn.find((node) => node.localName === 'input');
  input.value = '275'; input.blur();
  assert.deepEqual(plain(hass.services[0]), ['input_number', 'set_value', { entity_id: 'input_number.grate_target', value: 275 }]);
  btn.dispatchEvent({ type: 'click', target: btn });
  input = btn.find((node) => node.localName === 'input');
  input.value = '999'; input.blur();
  assert.equal(hass.services.length, 1);
  btn.dispatchEvent({ type: 'click', target: btn });
  input = btn.find((node) => node.localName === 'input');
  input.value = '250';
  input.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {} });
  assert.equal(hass.services.length, 1);
  hass.states['input_number.grate_target'].attributes.unit_of_measurement = '°C';
  card.hass = hass;
  assert.equal(btn.disabled, true);
  assert.equal(btn.textContent, 'Unit mismatch');
});

test('empty starter renders without fabricating a reading; disabled channels are hidden', () => {
  const card = new Card();
  card.setConfig({ columns: 3, channels: [{ sensor: '' }, { sensor: 'sensor.room', enabled: false }] });
  card.hass = fixture();
  assert.equal(card.querySelectorAll('[data-channel]').length, 1);
  assert.equal(card.querySelector('[data-role="temp"]').textContent, '—');
  assert.equal(card.querySelector('[data-role="status"]').textContent, 'Select a probe');
});

test('native high/low thresholds are associated by channel and rendered read-only, with disabled marker hidden', () => {
  const hass = fixture();
  const card = new Card();
  card.setConfig({ channels: [{ sensor: 'sensor.example_ch_1_temperature', target: 'input_number.grate_target' }, { sensor: 'sensor.renamed_brisket' }] });
  card.hass = hass;
  const first = card._tiles[0], second = card._tiles[1];
  assert.equal(first.querySelector('[data-role="high-alarm"]').textContent, 'High 250°F');
  assert.equal(first.querySelector('[data-role="low-alarm"]').textContent, 'Low 180°F (off)');
  assert.equal(first.querySelector('[data-role="high-alarm-tick"]').style.opacity, '1');
  assert.equal(first.querySelector('[data-role="low-alarm-tick"]').style.opacity, '0');
  assert.equal(second.querySelector('[data-role="native-alarms"]').hidden, true);
  hass.states['sensor.example_ch_1_high_alarm_threshold'].attributes.alarming = true;
  card.hass = hass;
  assert.equal(first.querySelector('[data-role="high-alarm"]').textContent, 'High 250°F !');
  assert.equal(hass.services.length, 0);
});

test('renamed thresholds resolve via actual integration unique ID or explicit override; unit mismatches rejected', () => {
  const hass = fixture();
  const probe = 'sensor.renamed_brisket', alarm = 'sensor.renamed_alarm';
  hass.entities[probe].unique_id = 'thermoworks_cloud-device-key-2';
  hass.entities[alarm] = { platform: 'thermoworks_cloud', device_id: 'synthetic', translation_key: 'high_alarm_threshold', unique_id: 'thermoworks_cloud-device-key-2-high-alarm-threshold' };
  hass.states[alarm] = { state: '100', attributes: { unit_of_measurement: '°C', enabled: true, alarming: false } };
  const card = new Card();
  card.setConfig({ channels: [{ sensor: probe }] });
  card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="high-alarm"]').textContent, 'High 100°C');
  card.setConfig({ channels: [{ sensor: probe, native_high: false }] });
  card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="native-alarms"]').hidden, true);
  delete hass.entities[alarm];
  card.setConfig({ channels: [{ sensor: probe, native_high: alarm }] });
  card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="high-alarm"]').textContent, 'High 100°C');
  hass.states[alarm].attributes.unit_of_measurement = '°F';
  card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="native-alarms"]').hidden, true);
});

test('never associate a generated threshold from a different known device', () => {
  const hass = fixture();
  hass.entities['sensor.example_ch_1_high_alarm_threshold'].device_id = 'other';
  const card = new Card();
  card.setConfig({ channels: [{ sensor: 'sensor.example_ch_1_temperature' }] });
  card.hass = hass;
  assert.equal(card._tiles[0].querySelector('[data-role="high-alarm"]').hidden, true);
});

function managedFixture() {
  const hass = fixture();
  const add = (id, device_id, translation_key, state, attributes = {}) => {
    hass.states[id] = { state: String(state), attributes };
    hass.entities[id] = { entity_id: id, platform: 'cook_manager', device_id, translation_key };
  };
  const rate = 'sensor.manager_brisket_rate';
  const grateRate = 'sensor.manager_grate_rate';
  add(rate, 'cm1', 'rate_of_rise', '12', { temperature_entity: 'sensor.renamed_brisket', role: 'meat', color: 'red', unit_of_measurement:'°C/h' });
  add('number.unusual_name', 'cm1', 'high_target', 95, { unit_of_measurement:'°C', min:0, max:150 });
  add('switch.unusual_arm', 'cm1', 'high_alarm', 'on');
  add('switch.unusual_notify', 'cm1', 'notifications', 'off');
  add('binary_sensor.unusual_triggered', 'cm1', 'high_alarm_triggered', 'off');
  add('binary_sensor.unusual_connected', 'cm1', 'connected', 'on');
  add('binary_sensor.unusual_too_hot', 'cm1', 'too_hot', 'off');
  add(grateRate, 'cm2', 'rate_of_rise', '2', { temperature_entity: 'sensor.example_ch_1_temperature', role:'ambient', unit_of_measurement:'°F/h' });
  add('number.grate_high', 'cm2', 'high_target', 250, { unit_of_measurement:'°F', min:32, max:500 });
  add('number.grate_low', 'cm2', 'low_target', 180, { unit_of_measurement:'°F', min:32, max:500 });
  add('switch.grate_high_arm', 'cm2', 'high_alarm', 'off');
  add('switch.grate_low_arm', 'cm2', 'low_alarm', 'on');
  add('switch.grate_notifications', 'cm2', 'notifications', 'on');
  add('binary_sensor.grate_connected', 'cm2', 'connected', 'on');
  add('binary_sensor.cook_active', 'hub', 'cook_active', 'on');
  add('number.master_target', 'hub', 'master_target', 195, { unit_of_measurement:'°F' });
  hass.devices = { cm1:{name_by_user:'Brisket'}, cm2:{name:'Grate'} };
  return hass;
}

test('source selector defaults to direct, switches to managed probes, restores original direct config', () => {
  const hass = managedFixture();
  assert.equal(Card.getStubConfig(hass).source, 'thermoworks_cloud');
  const editor = new Editor();
  editor.setConfig({title:'ThermoWorks',channels:[{sensor:'sensor.renamed_brisket',target:'input_number.brisket_target',min:0,max:120}]});
  editor.hass = hass;
  const source = editor.find((node) => node['aria-label'] === 'Temperature and alarm source');
  assert(source);
  assert.deepEqual(source.children.map((o) => o.textContent), ['ThermoWorks Cloud integration','Cook Manager integration']);
  source.value = 'cook_manager'; source.dispatchEvent({type:'change'});
  const config = editor.lastEvent.detail.config;
  assert.equal(config.source,'cook_manager');
  assert.equal(config.channels.length,2);
  assert.equal(config.channels[0].cook_probe,'sensor.manager_brisket_rate');
  assert.equal(config.channels[0].min,0);
  assert.equal(config.channels[0].target,undefined);
  assert.equal(editor.find((node) => node.textContent === '+ create new helper'),undefined);
  const picker = editor.find((node) => node['aria-label'] === 'Cook Manager probe');
  assert(picker);
  const newSource = editor.find((node) => node['aria-label'] === 'Temperature and alarm source');
  newSource.value = 'thermoworks_cloud'; newSource.dispatchEvent({type:'change'});
  assert.equal(editor.lastEvent.detail.config.channels[0].target,'input_number.brisket_target');
});

test('Cook Manager can be the sole card source for any HA temperature sensor', () => {
  const hass = managedFixture();
  hass.states['sensor.manager_brisket_rate'].attributes.temperature_entity = 'sensor.room';
  delete hass.states['sensor.renamed_brisket'];
  delete hass.states['sensor.example_ch_1_temperature'];
  delete hass.states['sensor.example_ch_2_temperature'];
  const cfg = Card.getStubConfig(hass);
  // Even if the linked raw grate is unavailable it remains a known managed probe.
  assert.equal(cfg.source,'cook_manager');
  assert(plain(cfg.channels).some((ch) => ch.sensor === 'sensor.room'));
});

test('managed mode displays linked temperature and only equivalent alarm controls', () => {
  const hass = managedFixture();
  const card = new Card();
  card.setConfig({source:'cook_manager',channels:[
    {sensor:'sensor.example_ch_1_temperature',cook_probe:'sensor.manager_brisket_rate',target:'input_number.grate_target',notify:'input_boolean.grate_notify'},
    {sensor:'sensor.example_ch_1_temperature',cook_probe:'sensor.manager_grate_rate'},
  ]});
  card.hass = hass;
  const meat = card._tiles[0], grate = card._tiles[1];
  assert.equal(meat.querySelector('[data-role="temp"]').textContent,'96°C');
  assert.equal(meat.querySelector('[data-role="manager-high-target"]').textContent,'High 95°C');
  assert.equal(meat.querySelector('[data-role="manager-low-row"]').style.display,'none');
  assert.equal(grate.querySelector('[data-role="manager-low-target"]').textContent,'Low 180°F');
  assert.equal(meat.querySelector('[data-role="native-alarms"]'),undefined);
  assert.equal(meat.querySelector('[data-role="notify-btn"]'),undefined);
  hass.states['binary_sensor.unusual_connected'].state='off'; card.hass=hass;
  assert.equal(meat.querySelector('[data-role="temp"]').textContent,'—');
  assert.equal(meat.querySelector('[data-role="status"]').textContent,'Not reporting');
});

test('Cook Manager writes only verified managed number/switch entities, not stale direct helpers', () => {
  const hass = managedFixture();
  const card = new Card();
  card.setConfig({source:'cook_manager',channels:[{sensor:'sensor.renamed_brisket',cook_probe:'sensor.manager_brisket_rate',target:'input_number.brisket_target',notify:'input_boolean.grate_notify'}]});
  card.hass = hass;
  const tile = card._tiles[0];
  const target = tile.querySelector('[data-role="manager-high-target"]');
  target.dispatchEvent({type:'click',target});
  const input = target.find((n)=>n.localName==='input');
  input.value='100'; input.blur();
  assert.deepEqual(plain(hass.services[0]),['number','set_value',{entity_id:'number.unusual_name',value:100}]);
  tile.querySelector('[data-role="manager-high-arm"]').dispatchEvent({type:'click'});
  assert.deepEqual(plain(hass.services[1]),['switch','turn_off',{entity_id:'switch.unusual_arm'}]);
  tile.querySelector('[data-role="manager-notify"]').dispatchEvent({type:'click'});
  assert.deepEqual(plain(hass.services[2]),['switch','turn_on',{entity_id:'switch.unusual_notify'}]);
  // The linked target disappears or is reassigned; never fall back to a direct helper.
  delete hass.states['sensor.manager_brisket_rate'];
  card.hass=hass;
  assert.equal(target.disabled,true);
  target.dispatchEvent({type:'click',target});
  assert.equal(hass.services.length,3);
});

test('ambiguous managed source mapping and unrelated master target fail closed', () => {
  const hass = managedFixture();
  hass.states['sensor.manager_grate_rate'].attributes.temperature_entity='sensor.renamed_brisket';
  const card = new Card();
  card.setConfig({source:'cook_manager',channels:[{sensor:'sensor.renamed_brisket',target:'input_number.brisket_target'}]});
  card.hass=hass;
  assert.equal(card._tiles[0].querySelector('[data-role="status"]').textContent,'Manager unavailable');
  assert.equal(card._tiles[0].querySelector('[data-role="manager-high-target"]').disabled,true);
  // Explicit rate-of-rise identity disambiguates separate managed probes.
  card.setConfig({source:'cook_manager',channels:[{sensor:'sensor.renamed_brisket',cook_probe:'sensor.manager_brisket_rate'}]});
  card.hass=hass;
  assert.equal(card._tiles[0].querySelector('[data-role="manager-high-target"]').textContent,'High 95°C');
  assert.equal(hass.services.length,0);
});
