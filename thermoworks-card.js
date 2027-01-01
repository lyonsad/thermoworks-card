// ThermoWorks Probes Card — v0.2.0-beta.2
// Derived from FireBoard Probes Card (MIT), lyonsad/fireboard-card.
// Circular gauge per channel, editable target temps, per-channel notify
// toggles, a visual editor for picking channels, and matches your Home
// Assistant theme exactly (fonts, backgrounds, colors) by using HA's own
// CSS variables instead of a custom palette, including for the gauge ring
// itself.
//
// Install: copy to /config/www/thermoworks-card.js, then add as a Lovelace
// resource (Settings > Dashboards > ... > Resources > Add Resource,
// URL: /local/thermoworks-card.js, type: JavaScript Module).

const RADIUS = 65;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const HOT = '#ff4d2e';
const DOMAIN = 'thermoworks_cloud';

function numberValue(value) {
  if (value === null || value === undefined || String(value).trim() === '') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

function temperatureUnit(unit) {
  const value = String(unit || '').trim();
  if (/^(?:°\s*)?c(?:elsius)?$/i.test(value)) return 'C';
  if (/^(?:°\s*)?f(?:ahrenheit)?$/i.test(value)) return 'F';
  return undefined;
}

// The integration suggests <device key>_ch_<number>_temperature, not a fixed
// thermoworks prefix. Renamed probes still carry entity registry platform and/or
// actual measurement metadata. High/low alarm thresholds, historical min/max,
// and fan setpoints can also be temperature-class entities; never auto-add them.
function isThermoworksProbe(id, hass) {
  if (typeof id !== 'string' || !id.startsWith('sensor.')) return false;
  const state = hass?.states?.[id];
  const attrs = state?.attributes || {};
  const entity = hass?.entities?.[id];
  const device = hass?.devices?.[entity?.device_id];
  const platform = entity?.platform;
  const thermoworksDevice = device?.identifiers?.some((identifier) =>
    Array.isArray(identifier) && identifier[0] === DOMAIN);
  if (platform && platform !== DOMAIN) return false;
  const declaredTemperature = attrs.device_class === 'temperature' ||
    !!temperatureUnit(attrs.unit_of_measurement) ||
    entity?.device_class === 'temperature' ||
    entity?.original_device_class === 'temperature';
  const generatedId = /_ch_\d+_temperature(?:_\d+)?$/i.test(id);
  const translationKey = entity?.translation_key;
  const metadata = Object.prototype.hasOwnProperty.call(attrs, 'channel_id') &&
    Object.prototype.hasOwnProperty.call(attrs, 'probe_failed') &&
    Object.prototype.hasOwnProperty.call(attrs, 'last_telemetry_saved');
  if (translationKey && translationKey !== 'temperature') return false;
  const name = attrs.friendly_name || '';
  if (/(?:^|[_.\s-])(?:set[_\s-]?point|set[_\s-]?temperature|(?:high|low)[_\s-]?alarm(?:[_\s-]?threshold)?|minimum|maximum)(?:$|[_.\s-])/i.test(id + ' ' + name)) return false;
  const source = platform === DOMAIN || thermoworksDevice;
  if (source) return (declaredTemperature || generatedId || translationKey === 'temperature') &&
    (metadata || generatedId || translationKey === 'temperature' ||
      (declaredTemperature && attrs.state_class === 'measurement' &&
       /(?:thermoworks|rfx)/i.test(id + ' ' + name)));
  // Cold frontend/legacy HA fallback: only accept the actual integration's
  // full measurement metadata signature, or a branded temperature channel
  // with the generated ID shape. A random room temperature or an alarm is not enough.
  return declaredTemperature && (metadata ||
    (generatedId && /(?:thermoworks|rfx)/i.test(id + ' ' + name)));
}

function discoverProbes(hass, entities = [], fallback = []) {
  const ids = new Set([...(entities || []), ...(fallback || []), ...Object.keys(hass?.states || {})]);
  return [...ids].filter((id) => isThermoworksProbe(id, hass)).sort((a, b) =>
    resolveChannelName({ sensor: a }, hass).localeCompare(resolveChannelName({ sensor: b }, hass), undefined, { numeric: true }) ||
    a.localeCompare(b));
}

const COOK_MANAGER = 'cook_manager';
const DIRECT = 'thermoworks_cloud';

// Cook Manager 0.1.6 exposes a rate_of_rise sensor on each managed probe.
// Its temperature_entity attribute is the link to the *original* HA sensor.
// Other entities are associated by device_id + translation_key, never names.
const cookRegistryCache = new WeakMap();
function cookManagerGroups(hass) {
  const registry = hass?.entities;
  if (!registry || typeof registry !== 'object') return [];
  if (cookRegistryCache.has(registry)) return cookRegistryCache.get(registry);
  const groups = new Map();
  for (const [id, entity] of Object.entries(registry)) {
    if (entity?.platform !== COOK_MANAGER || !entity.device_id || !entity.translation_key) continue;
    if (!groups.has(entity.device_id)) groups.set(entity.device_id, { device_id: entity.device_id });
    const group = groups.get(entity.device_id);
    const key = entity.translation_key;
    // Refuse ambiguous registry entries rather than operating the wrong alarm.
    group[key] = Object.hasOwn(group, key) ? null : entity.entity_id || id;
  }
  const result = [...groups.values()];
  cookRegistryCache.set(registry, result);
  return result;
}

function managedProbes(hass) {
  return cookManagerGroups(hass).flatMap((group) => {
    if (typeof group.rate_of_rise !== 'string' || !group.rate_of_rise.startsWith('sensor.')) return [];
    const attrs = hass.states?.[group.rate_of_rise]?.attributes;
    const sensor = attrs?.temperature_entity;
    if (typeof sensor !== 'string' || !sensor.startsWith('sensor.')) return [];
    const device = hass.devices?.[group.device_id];
    return [{ ...group, sensor, role: attrs.role, color: attrs.color,
      name: device?.name_by_user || device?.name || resolveChannelName({sensor}, hass) }];
  });
}
function resolveManagedProbe(ch, hass) {
  const probes = managedProbes(hass);
  if (ch.cook_probe) return probes.find((p) => p.rate_of_rise === ch.cook_probe);
  const matches = probes.filter((p) => p.sensor === ch.sensor);
  return matches.length === 1 ? matches[0] : undefined;
}

function discoverMode(hass, source, entities = [], fallback = []) {
  if (source === COOK_MANAGER) {
    return managedProbes(hass).sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric:true}))
      .map((p) => ({ sensor: p.sensor, cook_probe: p.rate_of_rise }));
  }
  return discoverProbes(hass, entities, fallback).map((sensor) => ({ sensor }));
}

function managedEntity(probe, key, domain) {
  const id = probe?.[key];
  return typeof id === 'string' && id.startsWith(`${domain}.`) ? id : undefined;
}

function helperUnitMatches(sensor, helper) {
  const source = temperatureUnit(sensor?.attributes?.unit_of_measurement);
  const helperUnit = helper?.attributes?.unit_of_measurement;
  // Unitless helpers are supported, but must be configured in the displayed unit.
  return !helperUnit || (!!source && source === temperatureUnit(helperUnit));
}

// Thresholds are read-only sensor entities, not writable number controls.
// Associate only when the channel identity can be established. A gateway can
// expose multiple channels with identical friendly names, so never pair by
// device or name alone.
function thresholdId(ch, hass, kind, entityByUniqueId) {
  const override = ch[`native_${kind}`];
  if (override === false) return undefined;
  if (typeof override === 'string' && override.startsWith('sensor.')) return override;
  const probe = hass?.entities?.[ch.sensor];
  const suffix = `${kind}_alarm_threshold`;
  const fromGeneratedId = typeof ch.sensor === 'string' &&
    ch.sensor.replace(/(_ch_\d+)_temperature$/i, `$1_${suffix}`);
  const candidates = [];
  if (typeof probe?.unique_id === 'string' && probe.unique_id.startsWith(`${DOMAIN}-`)) {
    const uniqueId = probe.unique_id.replace(/-\d+$/, (channel) => `${channel}-${kind}-alarm-threshold`);
    if (uniqueId !== probe.unique_id) candidates.push(entityByUniqueId?.get(uniqueId));
  }
  if (fromGeneratedId && fromGeneratedId !== ch.sensor) candidates.push(fromGeneratedId);
  for (const id of candidates) {
    if (!id) continue;
    const e = hass?.entities?.[id];
    const a = hass?.states?.[id]?.attributes;
    if (e?.platform && e.platform !== DOMAIN) continue;
    if (e?.translation_key && e.translation_key !== suffix) continue;
    if (probe?.device_id && e?.device_id && probe.device_id !== e.device_id) continue;
    if (a && (Object.prototype.hasOwnProperty.call(a, 'enabled') || Object.prototype.hasOwnProperty.call(a, 'alarming') || e?.translation_key === suffix)) return id;
  }
  return undefined;
}

function nativeAlarm(ch, hass, kind, entityByUniqueId) {
  const id = thresholdId(ch, hass, kind, entityByUniqueId);
  if (!id) return undefined;
  const state = hass.states[id];
  const probeUnit = temperatureUnit(hass.states[ch.sensor]?.attributes?.unit_of_measurement);
  const attrs = state?.attributes || {};
  const unit = temperatureUnit(attrs.unit_of_measurement);
  // Even explicit overrides are checked for units and alarm metadata.
  if (!unit || !probeUnit || unit !== probeUnit ||
      (!Object.prototype.hasOwnProperty.call(attrs, 'enabled') && !Object.prototype.hasOwnProperty.call(attrs, 'alarming'))) return undefined;
  const value = numberValue(state.state);
  if (!Number.isFinite(value)) return undefined;
  return { id, value, enabled: attrs.enabled, alarming: attrs.alarming === true };
}

function setGaugeTick(tick, value, min, max, visible) {
  if (!tick) return;
  if (!visible || !Number.isFinite(value)) {
    tick.style.opacity = '0';
    return;
  }
  const rad = ((-90 + clamp((value - min) / (max - min), 0, 1) * 360) * Math.PI) / 180;
  tick.setAttribute('x1', 80 + 57 * Math.cos(rad));
  tick.setAttribute('y1', 80 + 57 * Math.sin(rad));
  tick.setAttribute('x2', 80 + 74 * Math.cos(rad));
  tick.setAttribute('y2', 80 + 74 * Math.sin(rad));
  tick.style.opacity = '1';
}

function validReading(state) {
  const attrs = state?.attributes || {};
  return attrs.enabled !== false && attrs.probe_failed !== true &&
    Number.isFinite(numberValue(state?.state));
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function isCelsius(unit) {
  return /^(?:°\s*)?c(?:elsius)?$/i.test(String(unit || '').trim());
}

function getDefaultRange(unit) {
  return isCelsius(unit) ? { min: 0, max: 260 } : { min: 32, max: 500 };
}

function getGaugeRange(ch, unit) {
  const defaults = getDefaultRange(unit);
  const min = Number(ch.min ?? defaults.min);
  const max = Number(ch.max ?? defaults.max);
  return Number.isFinite(min) && Number.isFinite(max) && max > min
    ? { min, max }
    : defaults;
}

function resolveChannelName(ch, hass) {
  if (ch.name) return ch.name;
  const state = hass?.states?.[ch.sensor];
  return state?.attributes?.friendly_name || ch.sensor || 'Channel';
}

class ThermoworksCard extends HTMLElement {
  setConfig(config) {
    if (config.source && ![DIRECT, COOK_MANAGER].includes(config.source)) throw new Error('thermoworks-card: unsupported source');
    if (!config.channels || !Array.isArray(config.channels) || !config.channels.length) {
      throw new Error('thermoworks-card: you must define at least one channel in "channels"');
    }
    if (config.channels.some((ch) => !ch || typeof ch !== 'object' || Array.isArray(ch))) throw new Error('thermoworks-card: each channel must be an object');
    this.config = config;
    this._uid = Math.random().toString(36).slice(2, 9);
    this._editing = new Set();
    this._built = false;
  }

  set hass(hass) {
    this._hass = hass;
    if (this._entityRegistry !== hass.entities) {
      this._entityRegistry = hass.entities;
      this._entityByUniqueId = new Map(Object.entries(hass.entities || {})
        .filter(([, entry]) => entry?.unique_id)
        .map(([id, entry]) => [entry.unique_id, id]));
    }
    if (!this._built) {
      this._buildCard();
      this._built = true;
    }
    this._updateValues();
  }

  get _managerMode() { return this.config.source === COOK_MANAGER; }

  get _visibleChannels() {
    return this.config.channels.filter((ch) => ch.enabled !== false);
  }

  _buildCard() {
    const card = document.createElement('ha-card');
    if (this.config.title !== false) {
      card.header = this.config.title || (this._managerMode ? 'Cook Manager' : 'ThermoWorks');
    }

    const grid = document.createElement('div');
    const columns = Number.isInteger(this.config.columns) && this.config.columns > 0
      ? this.config.columns
      : 'auto-fill';
    const tracks = columns === 'auto-fill'
      ? 'auto-fill, minmax(140px, 1fr)'
      : `${columns}, minmax(0, 1fr)`;
    grid.style.cssText = `
      display: grid;
      grid-template-columns: repeat(${tracks});
      gap: 12px;
      padding: 0 16px 16px;
    `;

    this._visibleChannels.forEach((ch, i) => {
      const tile = document.createElement('div');
      tile.dataset.channel = i;
      tile.style.cssText = `
        background: var(--secondary-background-color);
        border: 1px solid var(--divider-color);
        border-radius: var(--ha-card-border-radius, 12px);
        padding: 12px 10px 10px; min-width: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
      `;

      const gaugeWrap = document.createElement('div');
      gaugeWrap.style.cssText = 'position:relative; width:min(130px,100%); aspect-ratio:1;';

      gaugeWrap.innerHTML = `
        <svg viewBox="0 0 160 160" width="100%" height="100%">
          <circle cx="80" cy="80" r="${RADIUS}" fill="none" stroke="var(--divider-color)" stroke-width="10"/>
          <circle data-role="value-arc" cx="80" cy="80" r="${RADIUS}" fill="none"
            stroke="var(--primary-color)" stroke-width="10" stroke-linecap="round"
            stroke-dasharray="${CIRCUMFERENCE}" stroke-dashoffset="${CIRCUMFERENCE}"
            style="transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset 0.6s ease;"/>
          <line data-role="low-alarm-tick" x1="80" y1="80" x2="80" y2="80"
            stroke="var(--info-color, #29b6f6)" stroke-width="3" stroke-linecap="round" style="opacity:0"/>
          <line data-role="high-alarm-tick" x1="80" y1="80" x2="80" y2="80"
            stroke="var(--error-color, #e53935)" stroke-width="3" stroke-linecap="round" style="opacity:0"/>
          <line data-role="target-tick"  x1="80" y1="80" x2="80" y2="80"
            stroke="var(--primary-text-color)" stroke-width="3" stroke-linecap="round"/>
        </svg>
      `;

      const center = document.createElement('div');
      center.style.cssText = `
        position: absolute; inset: 0;
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        font-family: var(--paper-font-body1_-_font-family, inherit);
      `;
      const tempEl = document.createElement('div');
      tempEl.dataset.role = 'temp';
      tempEl.style.cssText = `
        font-weight: 500;
        font-size: 1.5em;
        color: var(--primary-text-color);
        line-height: 1;
      `;
      const nameEl = document.createElement('div');
      nameEl.dataset.role = 'name';
      nameEl.textContent = resolveChannelName(ch, this._hass);
      nameEl.style.cssText = `
        margin-top: 4px;
        font-size: 0.8em;
        color: var(--secondary-text-color);
        text-align: center;
        max-width: 100px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      `;
      center.appendChild(tempEl);
      center.appendChild(nameEl);
      const statusEl = document.createElement('div');
      statusEl.dataset.role = 'status';
      statusEl.style.cssText = 'font-size:0.7em;color:var(--secondary-text-color);text-align:center;';
      center.appendChild(statusEl);
      gaugeWrap.appendChild(center);

      if (this._managerMode) {
        tile.appendChild(gaugeWrap);
        this._buildManagedControls(tile, ch, i);
        grid.appendChild(tile);
        return;
      }

      const controls = document.createElement('div');
      controls.style.cssText = 'display:flex; flex-wrap:wrap; align-items:center; gap:8px; width:100%; justify-content:center;';

      const targetBtn = document.createElement('button');
      targetBtn.dataset.role = 'target-btn';
      targetBtn.type = 'button';
      targetBtn.style.cssText = `
        background: var(--divider-color);
        border: none; border-radius: var(--mdc-shape-small, 6px);
        color: var(--secondary-text-color);
        font-family: inherit;
        font-size: 0.8em;
        padding: 5px 8px;
        cursor: pointer;
      `;
      targetBtn.addEventListener('click', (event) => {
        if (event.target?.localName === 'input') return;
        if (!ch.target || !ch.target.startsWith('input_number.')) {
          alert('No target helper is set for this channel yet. Edit the card and use "+ create new helper" or pick an existing input_number entity.');
          return;
        }
        this._openTargetEditor(i, targetBtn, ch);
      });

      const notifyBtn = document.createElement('button');
      notifyBtn.dataset.role = 'notify-btn';
      notifyBtn.type = 'button';
      notifyBtn.title = 'Toggle Home Assistant notification helper';
      notifyBtn.setAttribute('aria-label', 'Toggle Home Assistant notification helper');
      notifyBtn.style.cssText = `
        background: var(--divider-color);
        border: none; border-radius: var(--mdc-shape-small, 6px);
        width: 26px; height: 26px;
        display: flex; align-items: center; justify-content: center;
        cursor: pointer;
        font-size: 0.9em;
        color: var(--secondary-text-color);
      `;
      notifyBtn.textContent = '🔔';
      notifyBtn.addEventListener('click', () => {
        if (!ch.notify || !ch.notify.startsWith('input_boolean.')) {
          alert('No notify helper is set for this channel yet. Edit the card and use "+ create new helper" or pick an existing input_boolean entity.');
          return;
        }
        const state = this._hass.states[ch.notify]?.state;
        if (!['on', 'off'].includes(state)) return;
        Promise.resolve(this._hass.callService('input_boolean', state === 'on' ? 'turn_off' : 'turn_on', {
          entity_id: ch.notify,
        })).catch(() => alert('Could not update your Home Assistant notification helper.'));
      });

      controls.appendChild(targetBtn);
      controls.appendChild(notifyBtn);

      tile.appendChild(gaugeWrap);
      tile.appendChild(controls);
      const nativeAlarms = document.createElement('div');
      nativeAlarms.dataset.role = 'native-alarms';
      nativeAlarms.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;font-size:0.72em;line-height:1.2;color:var(--secondary-text-color);';
      nativeAlarms.setAttribute('aria-label', 'ThermoWorks native alarms (read only)');
      for (const kind of ['low', 'high']) {
        const tag = document.createElement('span');
        tag.dataset.role = `${kind}-alarm`;
        tag.hidden = true;
        tag.style.cssText = 'border:1px solid var(--divider-color);border-radius:5px;padding:4px 5px;';
        nativeAlarms.appendChild(tag);
      }
      nativeAlarms.hidden = true;
      tile.appendChild(nativeAlarms);
      grid.appendChild(tile);
    });

    card.appendChild(grid);
    this.innerHTML = '';
    this.appendChild(card);
    this._tiles = grid.querySelectorAll('[data-channel]');
  }

  _buildManagedControls(tile, ch, i) {
    const managerControls = document.createElement('div');
    managerControls.style.cssText = 'display:flex;flex-direction:column;gap:6px;align-items:center;width:100%;';
    const makeButton = (role, label, action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.role = role;
      button.textContent = label;
      button.style.cssText = 'background:var(--divider-color);border:none;border-radius:6px;color:var(--secondary-text-color);padding:5px 8px;font:inherit;font-size:0.8em;cursor:pointer;';
      button.addEventListener('click', action);
      return button;
    };
    for (const kind of ['high', 'low']) {
      const row = document.createElement('div');
      row.dataset.role = `manager-${kind}-row`;
      row.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:5px;width:100%;';
      const target = makeButton(`manager-${kind}-target`, `${kind} target`, (event) => {
        if (event.target?.localName === 'input') return;
        this._openTargetEditor(i, target, ch, kind);
      });
      target.title = 'Changing this Cook Manager target also arms its alarm';
      const arm = makeButton(`manager-${kind}-arm`, 'Arm', () => this._toggleManaged(ch, `${kind}_alarm`));
      row.appendChild(target);
      row.appendChild(arm);
      managerControls.appendChild(row);
    }
    const notify = makeButton('manager-notify', '🔔 Notifications', () => this._toggleManaged(ch, 'notifications'));
    managerControls.appendChild(notify);
    tile.appendChild(managerControls);
  }

  _toggleManaged(ch, key) {
    // Re-resolve the exact managed probe at the time of the click.
    if (!this._managerMode) return;
    const probe = resolveManagedProbe(ch, this._hass);
    const entity = managedEntity(probe, key, 'switch');
    const state = this._hass.states[entity]?.state;
    if (!entity || !['on', 'off'].includes(state)) return;
    Promise.resolve(this._hass.callService('switch', state === 'on' ? 'turn_off' : 'turn_on', {entity_id: entity}))
      .catch(() => alert('Could not update the Cook Manager switch.'));
  }

  _updateManagedTile(tile, ch, i, probe, sensorState, unit, min, max) {
    const targetMarker = tile.querySelector('[data-role="target-tick"]');
    setGaugeTick(targetMarker, NaN, min, max, false);
    for (const kind of ['high','low']) {
      const targetId = managedEntity(probe, `${kind}_target`, 'number');
      const alarmId = managedEntity(probe, `${kind}_alarm`, 'switch');
      const triggeredId = managedEntity(probe, `${kind}_alarm_triggered`, 'binary_sensor');
      const targetState = this._hass.states[targetId];
      const value = helperUnitMatches(sensorState, targetState) ? numberValue(targetState?.state) : NaN;
      const armState = this._hass.states[alarmId]?.state;
      const triggered = this._hass.states[triggeredId]?.state === 'on';
      const row = tile.querySelector(`[data-role="manager-${kind}-row"]`);
      const show = kind === 'high' || !!targetId || !!alarmId;
      row.style.display = show ? 'flex' : 'none';
      const target = tile.querySelector(`[data-role="manager-${kind}-target"]`);
      const arm = tile.querySelector(`[data-role="manager-${kind}-arm"]`);
      const label = kind === 'high' ? 'High' : 'Low';
      if (!this._editing.has(`${i}-${kind}`)) {
        target.textContent = Number.isFinite(value) ? `${label} ${value}${unit}` : `${label} —`;
      }
      target.disabled = !targetId || !Number.isFinite(value);
      arm.disabled = !alarmId || !['on','off'].includes(armState);
      arm.textContent = triggered ? 'Triggered !' : armState === 'on' ? 'Armed' : armState === 'off' ? 'Off' : '—';
      arm.setAttribute('aria-label', `Toggle ${label.toLowerCase()} Cook Manager alarm`);
      arm.setAttribute('aria-pressed', String(armState === 'on'));
      arm.style.color = triggered ? 'var(--error-color, #e53935)' : armState === 'on' ? 'var(--primary-color)' : 'var(--secondary-text-color)';
      setGaugeTick(tile.querySelector(`[data-role="${kind}-alarm-tick"]`), value, min, max, armState === 'on');
    }
    const notifyId = managedEntity(probe, 'notifications', 'switch');
    const notifyState = this._hass.states[notifyId]?.state;
    const notify = tile.querySelector('[data-role="manager-notify"]');
    notify.disabled = !notifyId || !['on','off'].includes(notifyState);
    notify.setAttribute('aria-pressed', String(notifyState === 'on'));
    notify.style.color = notifyState === 'on' ? HOT : 'var(--secondary-text-color)';
    notify.textContent = notifyState === 'on' ? '🔔 Notifications on' : notifyState === 'off' ? '🔕 Notifications off' : 'Notifications —';
  }

  _openTargetEditor(i, btn, ch, kind) {
    const managed = this._managerMode;
    if (managed !== !!kind || (kind && !['high','low'].includes(kind))) return;
    const editKey = managed ? `${i}-${kind}` : i;
    if (this._editing.has(editKey)) return;
    const probe = managed ? resolveManagedProbe(ch, this._hass) : undefined;
    const id = managed ? managedEntity(probe, `${kind}_target`, 'number') : ch.target;
    const sensor = managed ? probe?.sensor : ch.sensor;
    const domain = managed ? 'number' : 'input_number';
    if (typeof id !== 'string' || !id.startsWith(`${domain}.`)) return;
    this._editing.add(editKey);
    const helper = this._hass.states[id];
    const current = helper?.state ?? '';
    if (!helperUnitMatches(this._hass.states[sensor], helper) ||
        !Number.isFinite(numberValue(current))) {
      this._editing.delete(editKey);
      return;
    }
    btn.innerHTML = '';
    const input = document.createElement('input');
    input.type = 'number';
    input.value = current;
    input.style.cssText = `
      width: 52px; text-align: center;
      background: transparent; border: none; border-bottom: 1px solid var(--secondary-text-color);
      color: var(--primary-text-color); font-family: inherit; font-size: 1em;
      outline: none;
    `;
    let finished = false;
    const commit = (cancel = false) => {
      if (finished) return;
      finished = true;
      const value = numberValue(input.value);
      const min = numberValue(helper.attributes?.min);
      const max = numberValue(helper.attributes?.max);
      if (!cancel && Number.isFinite(value) &&
          (!Number.isFinite(min) || value >= min) && (!Number.isFinite(max) || value <= max)) {
        const currentProbe = managed ? resolveManagedProbe(ch, this._hass) : undefined;
        const stillLinked = managed ? managedEntity(currentProbe, `${kind}_target`, 'number') === id && currentProbe.sensor === sensor
          : this.config.channels.includes(ch) && ch.target === id;
        const currentHelper = this._hass.states[id];
        const currentSensor = this._hass.states[sensor];
        if (this._managerMode === managed && stillLinked && currentHelper &&
            Number.isFinite(numberValue(currentHelper.state)) && helperUnitMatches(currentSensor, currentHelper)) {
          Promise.resolve(this._hass.callService(domain, 'set_value', { entity_id: id, value }))
            .catch(() => alert('Could not set the temperature target.'));
        }
      } else if (!cancel && Number.isFinite(value)) {
        alert('The target is outside the helper range.');
      }
      this._editing.delete(editKey);
      this._updateValues();
    };
    input.addEventListener('blur', () => commit());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); commit(true); }
    });
    btn.appendChild(input);
    input.focus();
    input.select();
  }

  _updateValues() {
    if (!this._tiles) return;
    this._visibleChannels.forEach((ch, i) => {
      const tile = this._tiles[i];
      if (!tile) return;

      const probe = this._managerMode ? resolveManagedProbe(ch, this._hass) : undefined;
      const sensorId = this._managerMode ? probe?.sensor : ch.sensor;
      const sensorState = this._hass.states[sensorId];
      const unit = sensorState?.attributes?.unit_of_measurement || '°F';
      const { min, max } = getGaugeRange(ch, unit);

      const nameEl = tile.querySelector('[data-role="name"]');
      if (nameEl) nameEl.textContent = ch.name || probe?.name || resolveChannelName(ch, this._hass);

      const rawVal = numberValue(sensorState?.state);
      const disconnected = this._managerMode && this._hass.states[managedEntity(probe,'connected','binary_sensor')]?.state === 'off';
      const hasVal = validReading(sensorState) && !disconnected;

      const tempEl = tile.querySelector('[data-role="temp"]');
      tempEl.textContent = hasVal ? `${Math.round(rawVal)}${unit}` : '—';
      const status = tile.querySelector('[data-role="status"]');
      if (status) {
        status.textContent = this._managerMode && !probe ? 'Manager unavailable' : disconnected ? 'Not reporting' : sensorState?.attributes?.probe_failed === true ? 'Probe failed'
          : sensorState?.attributes?.enabled === false ? 'Disabled'
          : hasVal ? (sensorState?.attributes?.alarming === true ? 'Alarm active' : '') : ch.sensor ? 'No reading' : 'Select a probe';
        status.hidden = !status.textContent;
      }
      const timestamp = sensorState?.attributes?.last_telemetry_saved;
      tempEl.title = timestamp ? `Last telemetry: ${timestamp}` : '';

      const arc = tile.querySelector('[data-role="value-arc"]');
      const fraction = hasVal ? clamp((rawVal - min) / (max - min), 0, 1) : 0;
      arc.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE * (1 - fraction)));

      if (this._managerMode) {
        this._updateManagedTile(tile, ch, i, probe, sensorState, unit, min, max);
        return;
      }

      const targetState = ch.target ? this._hass.states[ch.target] : undefined;
      const compatibleTarget = helperUnitMatches(sensorState, targetState);
      const targetVal = compatibleTarget ? numberValue(targetState?.state) : NaN;
      const tick = tile.querySelector('[data-role="target-tick"]');
      setGaugeTick(tick, targetVal, min, max, Number.isFinite(targetVal));

      const nativeContainer = tile.querySelector('[data-role="native-alarms"]');
      let showNative = false;
      for (const kind of ['low', 'high']) {
        const alarm = nativeAlarm(ch, this._hass, kind, this._entityByUniqueId);
        const tag = tile.querySelector(`[data-role="${kind}-alarm"]`);
        const marker = tile.querySelector(`[data-role="${kind}-alarm-tick"]`);
        if (tag) {
          tag.hidden = !alarm;
          tag.style.display = alarm ? '' : 'none';
          if (alarm) {
            showNative = true;
            const label = kind === 'low' ? 'Low' : 'High';
            tag.textContent = `${label} ${alarm.value}${unit}${alarm.enabled === false ? ' (off)' : alarm.alarming ? ' !' : ''}`;
            tag.title = alarm.alarming ? 'ThermoWorks alarm active' : 'Read-only ThermoWorks alarm threshold';
            tag.style.color = alarm.alarming ? 'var(--error-color, #e53935)' : 'var(--secondary-text-color)';
            tag.style.borderColor = alarm.alarming ? 'var(--error-color, #e53935)' : 'var(--divider-color)';
          }
        }
        setGaugeTick(marker, alarm?.value, min, max, !!alarm && alarm.enabled === true);
      }
      if (nativeContainer) {
        nativeContainer.hidden = !showNative;
        nativeContainer.style.display = showNative ? 'flex' : 'none';
      }

      const targetBtn = tile.querySelector('[data-role="target-btn"]');
      if (!this._editing.has(i)) {
        if (!ch.target) {
          targetBtn.textContent = 'no helper set';
        } else {
          targetBtn.textContent = !compatibleTarget ? 'Unit mismatch'
            : !Number.isFinite(targetVal) ? 'Target unavailable' : `🎯 ${targetVal}${unit}`;
        }
      }

      targetBtn.disabled = !!ch.target && (!ch.target.startsWith('input_number.') || !compatibleTarget || !Number.isFinite(numberValue(targetState?.state)));
      targetBtn.title = compatibleTarget ? 'Edit Home Assistant target helper' : 'Target and probe must use the same temperature unit';
      const notifyBtn = tile.querySelector('[data-role="notify-btn"]');
      const notifyOn = ch.notify && this._hass.states[ch.notify]?.state === 'on';
      const notifyState = this._hass.states[ch.notify]?.state;
      notifyBtn.disabled = !!ch.notify && (!ch.notify.startsWith('input_boolean.') || !['on', 'off'].includes(notifyState));
      notifyBtn.setAttribute('aria-pressed', String(!!notifyOn));
      notifyBtn.style.opacity = ch.notify ? '1' : '0.4';
      notifyBtn.style.background = notifyOn ? 'rgba(255,80,40,0.18)' : 'var(--divider-color)';
      notifyBtn.style.color = notifyOn ? HOT : 'var(--secondary-text-color)';
    });
  }

  getCardSize() {
    return Math.ceil((this._visibleChannels.length || 1) / 3) * 3 + 1;
  }

  static getStubConfig(hass, entities = [], entitiesFallback = []) {
    const direct = discoverMode(hass, DIRECT, entities, entitiesFallback);
    const managed = discoverMode(hass, COOK_MANAGER);
    const source = direct.length || !managed.length ? DIRECT : COOK_MANAGER;
    const channels = source === DIRECT ? direct : managed;
    return {
      title: source === DIRECT ? 'ThermoWorks' : 'Cook Manager',
      source,
      channels: channels.length ? channels : [{ sensor: '' }],
    };
  }

  static getConfigElement() {
    return document.createElement('thermoworks-card-editor');
  }
}

// -------------------- Visual editor --------------------
// Lets you check which channels show on the card, edit each channel's
// entities inline, and add/remove channels — no YAML required.

let pickerListId = 0;

class ThermoworksCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = JSON.parse(JSON.stringify(config || {}));
    if (!this._config.channels) this._config.channels = [];
    this._built = false;
    this._render();
  }

  set hass(hass) {
    const hadHass = !!this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (this._built && hadHass) this._refreshPickers();
    else this._render();
  }

  _fireChanged() {
    this.dispatchEvent(
      new CustomEvent('config-changed', {
        detail: { config: this._config },
        bubbles: true,
        composed: true,
      })
    );
  }

  _entityPicker(value, includeDomain, onChange) {
    if (!customElements.get('ha-entity-picker')) {
      const input = document.createElement('input');
      const list = document.createElement('datalist');
      list.id = `thermoworks-entities-${++pickerListId}`;
      input.setAttribute('list', list.id);
      input.value = value || '';
      input.placeholder = 'Entity ID';
      input.style.cssText = 'display:block; width:100%; box-sizing:border-box; margin-bottom:4px;';
      Object.keys(this._hass?.states || {})
        .filter((id) => !includeDomain || id.startsWith(`${includeDomain}.`))
        .forEach((id) => {
          const option = document.createElement('option');
          option.value = id;
          list.appendChild(option);
        });
      input.addEventListener('change', () => onChange(input.value));
      const fallback = document.createElement('span');
      fallback.appendChild(input);
      fallback.appendChild(list);
      return fallback;
    }
    const picker = document.createElement('ha-entity-picker');
    picker.hass = this._hass;
    picker.value = value || '';
    picker.includeDomains = includeDomain ? [includeDomain] : undefined;
    picker.allowCustomEntity = true;
    picker.style.cssText = 'display:block; margin-bottom:4px;';
    picker.addEventListener('value-changed', (e) => {
      e.stopPropagation();
      onChange(e.detail.value);
    });
    return picker;
  }

  async _createInputNumberHelper(ch) {
    const unit = this._hass?.states?.[ch.sensor]?.attributes?.unit_of_measurement;
    if (!temperatureUnit(unit)) return alert('Select a temperature probe with known units first.');
    if (this._creatingHelpers?.has(ch)) return;
    (this._creatingHelpers ||= new Set()).add(ch);
    try {
      const name = `${resolveChannelName(ch, this._hass)} target`;
      const result = await this._hass.callWS({
        type: 'input_number/create',
        name,
        min: getGaugeRange(ch, this._hass?.states?.[ch.sensor]?.attributes?.unit_of_measurement).min,
        max: getGaugeRange(ch, this._hass?.states?.[ch.sensor]?.attributes?.unit_of_measurement).max,
        step: 1,
        unit_of_measurement: unit,
        icon: 'mdi:thermometer',
      });
      if (!result?.id) throw new Error('No helper ID returned');
      ch.target = result.id.startsWith('input_number.') ? result.id : `input_number.${result.id}`;
      this._fireChanged();
      this._render();
    } catch (err) {
      alert(`Couldn't create helper: ${err.message || err}. You can create one manually under Settings > Devices & Services > Helpers instead.`);
    } finally { this._creatingHelpers.delete(ch); }
  }

  async _createInputBooleanHelper(ch) {
    if (!ch.sensor) return alert('Select a temperature probe first.');
    if (this._creatingHelpers?.has(ch)) return;
    (this._creatingHelpers ||= new Set()).add(ch);
    try {
      const name = `${resolveChannelName(ch, this._hass)} notify`;
      const result = await this._hass.callWS({
        type: 'input_boolean/create',
        name,
        icon: 'mdi:bell',
      });
      if (!result?.id) throw new Error('No helper ID returned');
      ch.notify = result.id.startsWith('input_boolean.') ? result.id : `input_boolean.${result.id}`;
      this._fireChanged();
      this._render();
    } catch (err) {
      alert(`Couldn't create helper: ${err.message || err}. You can create one manually under Settings > Devices & Services > Helpers instead.`);
    } finally { this._creatingHelpers.delete(ch); }
  }

  _createHelperButton(label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = `
      border: none; background: transparent; color: var(--primary-color);
      font-size: 11px; cursor: pointer; padding: 0; text-decoration: underline;
    `;
    btn.addEventListener('click', onClick);
    return btn;
  }

  _render() {
    this.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'padding: 8px 4px; display:flex; flex-direction:column; gap:16px;';

    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex; gap:12px;';

    const titleField = document.createElement('div');
    titleField.style.flex = '1';
    titleField.innerHTML = `<label style="font-size:12px; color:var(--secondary-text-color);">Title</label>`;
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.value = this._config.title || '';
    titleInput.placeholder = 'ThermoWorks';
    titleInput.style.cssText = 'width:100%; box-sizing:border-box; padding:6px; border-radius:4px; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color);';
    titleInput.addEventListener('change', (e) => {
      this._config.title = e.target.value;
      this._fireChanged();
    });
    titleField.appendChild(titleInput);

    const colField = document.createElement('div');
    colField.style.width = '90px';
    colField.innerHTML = `<label style="font-size:12px; color:var(--secondary-text-color);">Columns</label>`;
    const colInput = document.createElement('input');
    colInput.type = 'number';
    colInput.min = '1';
    colInput.value = Number.isFinite(this._config.columns) ? this._config.columns : '';
    colInput.placeholder = 'auto';
    colInput.style.cssText = 'width:100%; box-sizing:border-box; padding:6px; border-radius:4px; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color);';
    colInput.addEventListener('change', (e) => {
      const v = parseInt(e.target.value, 10);
      this._config.columns = Number.isFinite(v) && v > 0 ? v : undefined;
      this._fireChanged();
    });
    colField.appendChild(colInput);

    topRow.appendChild(titleField);
    topRow.appendChild(colField);
    wrap.appendChild(topRow);

    const sourceField = document.createElement('div');
    const sourceLabel = document.createElement('label');
    sourceLabel.textContent = 'Temperature and alarm source';
    sourceLabel.style.cssText = 'display:block;font-size:12px;color:var(--secondary-text-color);margin-bottom:4px;';
    sourceField.appendChild(sourceLabel);
    const sourceSelect = document.createElement('select');
    sourceSelect.setAttribute('aria-label', 'Temperature and alarm source');
    sourceSelect.style.cssText = 'width:100%;padding:8px;color:var(--primary-text-color);background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:4px;';
    for (const [value,label] of [[DIRECT,'ThermoWorks Cloud integration'],[COOK_MANAGER,'Cook Manager integration']]) {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = label; sourceSelect.appendChild(opt);
    }
    sourceSelect.value = this._config.source || DIRECT;
    const sourceHint = document.createElement('div');
    sourceHint.textContent = sourceSelect.value === COOK_MANAGER
      ? 'Uses Cook Manager alarms with any linked HA temperature integration. ThermoWorks Cloud is not required. Editing a target arms its alarm.'
      : 'Uses ThermoWorks Cloud entities and optional Home Assistant helpers.';
    sourceHint.style.cssText = 'font-size:11px;color:var(--secondary-text-color);margin-top:4px;';
    sourceSelect.addEventListener('change', () => {
      const old = this._config.source || DIRECT;
      const next = sourceSelect.value;
      if (old === next || ![DIRECT,COOK_MANAGER].includes(next)) return;
      (this._sourceChannels ||= {})[old] = this._config.channels;
      const found = discoverMode(this._hass, next);
      const previous = this._sourceChannels[next];
      this._config.channels = previous || (found.length ? found.map((ch) => {
        const match = this._config.channels.find((existing) => existing.sensor === ch.sensor);
        // Preserve visual choices but do not transplant incompatible alarm config.
        return match ? {...ch, name:match.name, min:match.min, max:match.max, enabled:match.enabled} : ch;
      }) : [{sensor:''}]);
      if (this._config.title === 'ThermoWorks' || this._config.title === 'Cook Manager') {
        this._config.title = next === COOK_MANAGER ? 'Cook Manager' : 'ThermoWorks';
      }
      this._config.source = next;
      this._fireChanged();
      this._render();
    });
    sourceField.appendChild(sourceSelect);
    sourceField.appendChild(sourceHint);
    wrap.appendChild(sourceField);
    const managerMode = sourceSelect.value === COOK_MANAGER;

    const discoveryButton = document.createElement('button');
    discoveryButton.type = 'button';
    discoveryButton.textContent = managerMode ? 'Discover Cook Manager probes' : 'Discover ThermoWorks probes';
    discoveryButton.style.cssText = 'align-self:flex-start;padding:6px 10px;color:var(--primary-color);background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:6px;cursor:pointer;';
    discoveryButton.addEventListener('click', () => {
      const existing = new Set(this._config.channels.map((ch) => managerMode ? ch.cook_probe || ch.sensor : ch.sensor).filter(Boolean));
      const discoveries = discoverMode(this._hass, sourceSelect.value).filter((ch) =>
        !existing.has(managerMode ? ch.cook_probe : ch.sensor) && !existing.has(ch.sensor));
      if (!discoveries.length) return alert('No additional probes found for this source. Verify that the integration is set up.');
      // Replace only a genuinely empty starter; preserve configured channels and helpers.
      if (this._config.channels.length === 1 &&
          !this._config.channels[0].sensor && Object.keys(this._config.channels[0]).every((k) => k === 'sensor')) {
        this._config.channels = [];
      }
      this._config.channels.push(...discoveries);
      this._fireChanged();
      this._render();
    });
    wrap.appendChild(discoveryButton);

    const channelsHeader = document.createElement('div');
    channelsHeader.textContent = 'Channels';
    channelsHeader.style.cssText = 'font-size:13px; font-weight:500; color:var(--primary-text-color); margin-top:4px;';
    wrap.appendChild(channelsHeader);

    const list = document.createElement('div');
    list.style.cssText = 'display:flex; flex-direction:column; gap:10px;';

    this._config.channels.forEach((ch, i) => {
      const row = document.createElement('div');
      row.style.cssText = `
        border: 1px solid var(--divider-color);
        border-radius: 8px;
        padding: 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        background: var(--card-background-color);
      `;

      const topLine = document.createElement('div');
      topLine.style.cssText = 'display:flex; align-items:center; gap:8px;';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = ch.enabled !== false;
      checkbox.title = 'Show this channel on the card';
      checkbox.addEventListener('change', (e) => {
        ch.enabled = e.target.checked;
        this._fireChanged();
      });

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.value = ch.name || '';
      const deviceName = this._hass?.states?.[ch.sensor]?.attributes?.friendly_name;
      nameInput.placeholder = deviceName ? `Default: ${deviceName}` : 'Display name (optional)';
      nameInput.title = 'Leave blank to use the sensor\'s name from Home Assistant';
      nameInput.style.cssText = 'flex:1; padding:6px; border-radius:4px; border:1px solid var(--divider-color); background:var(--secondary-background-color); color:var(--primary-text-color);';
      nameInput.addEventListener('change', (e) => {
        ch.name = e.target.value || undefined;
        this._fireChanged();
      });

      const removeBtn = document.createElement('button');
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove channel';
      removeBtn.disabled = this._config.channels.length === 1;
      removeBtn.style.cssText = 'border:none; background:transparent; color:var(--secondary-text-color); cursor:pointer; font-size:14px; padding:4px 8px;';
      removeBtn.addEventListener('click', () => {
        this._config.channels.splice(i, 1);
        this._fireChanged();
        this._render();
      });

      topLine.appendChild(checkbox);
      topLine.appendChild(nameInput);
      topLine.appendChild(removeBtn);
      row.appendChild(topLine);

      if (managerMode) {
        const label = document.createElement('label');
        label.textContent = 'Cook Manager probe';
        label.style.cssText = 'font-size:11px;color:var(--secondary-text-color);';
        row.appendChild(label);
        const managerPicker = document.createElement('select');
        managerPicker.setAttribute('aria-label', 'Cook Manager probe');
        managerPicker.style.cssText = 'width:100%;padding:6px;border-radius:4px;color:var(--primary-text-color);background:var(--card-background-color);';
        const blank = document.createElement('option');
        blank.value = ''; blank.textContent = 'Select a managed probe'; managerPicker.appendChild(blank);
        const probes = managedProbes(this._hass);
        for (const probe of probes) {
          const option = document.createElement('option');
          option.value = probe.rate_of_rise; option.textContent = `${probe.name} (${probe.role || 'probe'})`;
          managerPicker.appendChild(option);
        }
        const current = resolveManagedProbe(ch, this._hass);
        if (ch.cook_probe && !current) {
          const missing = document.createElement('option');
          missing.value = ch.cook_probe; missing.textContent = 'Configured probe unavailable'; managerPicker.appendChild(missing);
        }
        managerPicker.value = current?.rate_of_rise || ch.cook_probe || '';
        managerPicker.addEventListener('change', () => {
          const p = managedProbes(this._hass).find((candidate) => candidate.rate_of_rise === managerPicker.value);
          ch.cook_probe = p?.rate_of_rise || '';
          ch.sensor = p?.sensor || '';
          this._fireChanged();
        });
        row.appendChild(managerPicker);
      } else {
      const pickerGrid = document.createElement('div');
      pickerGrid.style.cssText = 'display:grid; grid-template-columns: 1fr 1fr 1fr; gap:6px;';

      const sensorWrap = document.createElement('div');
      sensorWrap.innerHTML = `<label style="font-size:11px; color:var(--secondary-text-color);">Temperature sensor</label>`;
      sensorWrap.appendChild(this._entityPicker(ch.sensor, 'sensor', (v) => { ch.sensor = v; this._fireChanged(); }));

      const targetWrap = document.createElement('div');
      targetWrap.innerHTML = `<label style="font-size:11px; color:var(--secondary-text-color);">Target helper</label>`;
      targetWrap.appendChild(this._entityPicker(ch.target, 'input_number', (v) => { ch.target = v; this._fireChanged(); this._render(); }));
      if (!ch.target) {
        targetWrap.appendChild(this._createHelperButton('+ create new helper', () => this._createInputNumberHelper(ch)));
      }

      const notifyWrap = document.createElement('div');
      notifyWrap.innerHTML = `<label style="font-size:11px; color:var(--secondary-text-color);">Notify helper</label>`;
      notifyWrap.appendChild(this._entityPicker(ch.notify, 'input_boolean', (v) => { ch.notify = v; this._fireChanged(); this._render(); }));
      if (!ch.notify) {
        notifyWrap.appendChild(this._createHelperButton('+ create new helper', () => this._createInputBooleanHelper(ch)));
      }

      pickerGrid.appendChild(sensorWrap);
      pickerGrid.appendChild(targetWrap);
      pickerGrid.appendChild(notifyWrap);
      row.appendChild(pickerGrid);

      const nativeGrid = document.createElement('div');
      nativeGrid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;';
      for (const kind of ['low', 'high']) {
        const field = document.createElement('div');
        const label = document.createElement('label');
        label.textContent = `Native ${kind} alarm (optional override)`;
        label.style.cssText = 'font-size:11px;color:var(--secondary-text-color);';
        field.appendChild(label);
        field.appendChild(this._entityPicker(ch[`native_${kind}`] || '', 'sensor', (v) => {
          ch[`native_${kind}`] = v || undefined;
          this._fireChanged();
        }));
        nativeGrid.appendChild(field);
      }
      row.appendChild(nativeGrid);
      }

      const rangeRow = document.createElement('div');
      rangeRow.style.cssText = 'display:flex; gap:12px; align-items:center;';
      rangeRow.innerHTML = `<label style="font-size:11px; color:var(--secondary-text-color);">Gauge range</label>`;

      const minInput = document.createElement('input');
      minInput.type = 'number';
      minInput.value = ch.min ?? getGaugeRange(ch, this._hass?.states?.[ch.sensor]?.attributes?.unit_of_measurement).min;
      minInput.style.cssText = 'width:70px; padding:4px; border-radius:4px; border:1px solid var(--divider-color); background:var(--secondary-background-color); color:var(--primary-text-color);';
      minInput.addEventListener('change', (e) => {
        ch.min = parseFloat(e.target.value);
        this._fireChanged();
      });

      const dash = document.createElement('span');
      dash.textContent = '–';
      dash.style.color = 'var(--secondary-text-color)';

      const maxInput = document.createElement('input');
      maxInput.type = 'number';
      maxInput.value = ch.max ?? getGaugeRange(ch, this._hass?.states?.[ch.sensor]?.attributes?.unit_of_measurement).max;
      maxInput.style.cssText = 'width:70px; padding:4px; border-radius:4px; border:1px solid var(--divider-color); background:var(--secondary-background-color); color:var(--primary-text-color);';
      maxInput.addEventListener('change', (e) => {
        ch.max = parseFloat(e.target.value);
        this._fireChanged();
      });

      rangeRow.appendChild(minInput);
      rangeRow.appendChild(dash);
      rangeRow.appendChild(maxInput);
      row.appendChild(rangeRow);

      list.appendChild(row);
    });

    wrap.appendChild(list);

    const addBtn = document.createElement('button');
    addBtn.textContent = '+ Add channel';
    addBtn.style.cssText = `
      align-self: flex-start;
      border: 1px solid var(--divider-color);
      background: var(--card-background-color);
      color: var(--primary-text-color);
      border-radius: 6px;
      padding: 8px 12px;
      cursor: pointer;
      font-size: 13px;
    `;
    addBtn.addEventListener('click', () => {
      this._config.channels.push({
        sensor: '',
      });
      this._fireChanged();
      this._render();
    });
    wrap.appendChild(addBtn);

    this.appendChild(wrap);
    this._built = true;
  }

  _refreshPickers() {
    this.querySelectorAll('ha-entity-picker').forEach((picker) => {
      picker.hass = this._hass;
    });
  }
}

if (!customElements.get('thermoworks-card')) customElements.define('thermoworks-card', ThermoworksCard);
if (!customElements.get('thermoworks-card-editor')) customElements.define('thermoworks-card-editor', ThermoworksCardEditor);

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === 'thermoworks-card')) window.customCards.push({
  type: 'thermoworks-card',
  name: 'ThermoWorks Probes Card',
  description:
    'Circular gauges for ThermoWorks Cloud or Cook Manager temperature probes per channel that match your Home Assistant theme, with editable target temps, notify toggles, and a visual channel picker.',
  preview: true,
  documentationURL: 'https://github.com/lyonsad/thermoworks-card#adding-the-card',
});
