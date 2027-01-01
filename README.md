# ThermoWorks Probes Card

[![Validate](https://github.com/lyonsad/thermoworks-card/actions/workflows/validate.yaml/badge.svg?branch=main&event=push)](https://github.com/lyonsad/thermoworks-card/actions/workflows/validate.yaml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Home Assistant dashboard card for ThermoWorks RFX and other temperature
probes exposed by the [ThermoWorks Cloud integration](https://github.com/a2hill/ha-thermoworks-cloud)
or managed by [Cook Manager](https://github.com/geofox784/ha-cook-manager).
**Choose either source. ThermoWorks Cloud is not required when Cook Manager is
configured with a different Home Assistant temperature integration.**
See your cooking temperatures, edit local targets, and toggle Home Assistant
notifications, all in one place. Based on the [FireBoard Probes Card](https://github.com/lyonsad/fireboard-card).

![ThermoWorks Probes Card showing the grate, two breast probes and two leg probes during a chicken cook](images/thermoworks-card-example.png)

*Chicken cook example: grate, two breast probes and two leg probes.*

## Features

- Circular temperature gauges that use your Home Assistant light/dark theme.
- Select **ThermoWorks Cloud integration** or **Cook Manager integration** in the visual editor.
- Visual setup with automatic discovery of actual ThermoWorks Cloud temperature
  channels (including the gateway's wired probe where exposed). Rescan when adding probes.
- Choose which probes to display, custom names, gauge range, columns and °F/°C.
- Automatically display reported native high/low thresholds and active alarm
  indicators on the corresponding gauge, read-only.
- Optional editable target temperature and notification toggle per channel using
  Home Assistant helpers. The editor can create the helpers on request.
- Unavailable, disabled and failed probes do not display a fabricated temperature.
- No API key, separate cloud connection, polling, or extra integration needed by
  the card. It reads entities already present in Home Assistant.

This is an independent frontend card, not an official ThermoWorks product.
The source integration provides the hardware support and telemetry; Cook Manager
uses linked HA temperature entities and supplies its managed alarm controls.

## Install

### Prerequisite: choose one source

- **ThermoWorks Cloud mode:** Install [ThermoWorks Cloud](https://github.com/a2hill/ha-thermoworks-cloud)
  by a2hill, configure its API key and verify the temperature entities exist.
- **Cook Manager mode:** Install [Cook Manager](https://github.com/geofox784/ha-cook-manager)
  and configure its probes using your existing Home Assistant temperature
  entities. Any compatible HA temperature integration can provide those entities,
  such as MEATER, Bluetooth or MQTT. **You do not need ThermoWorks hardware,
  a ThermoWorks Cloud account, or the ThermoWorks Cloud integration** if Cook Manager
  already has a working non-ThermoWorks temperature source. You do not need
  Cook Manager's dashboard card either.

Neither mode connects to a vendor cloud directly; the card reads HA entities.

### Home Assistant Community Store / Marketplace (HACS)

[![Open this repository in HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=lyonsad&repository=thermoworks-card&category=plugin)

1. In HACS, open **⋮ → Custom repositories**, add
   `https://github.com/lyonsad/thermoworks-card` as **Dashboard** (plugin).
   This is required until the card is accepted into the default catalogue.
2. Open **ThermoWorks Probes Card**, enable prereleases if using a beta, and download.
3. Refresh your browser. Verify the JavaScript Module resource
   `/hacsfiles/thermoworks-card/thermoworks-card.js` if the card does not appear.

### Manual install

Download `thermoworks-card.js` from [Releases](https://github.com/lyonsad/thermoworks-card/releases).
Copy it to `/config/www/thermoworks-card.js`, then go to
**Settings → Dashboards → ⋮ → Resources → Add Resource** and set
`/local/thermoworks-card.js` as a JavaScript Module. Refresh your browser.

## Add the card

Dashboard → Edit → Add Card → search **ThermoWorks Probes Card**. Choose the
**Temperature and alarm source** in the visual editor:

| Source | Temperature | Target and notification controls |
| --- | --- | --- |
| ThermoWorks Cloud integration (default) | Actual ThermoWorks temperature entities | Local HA helpers; native ThermoWorks thresholds read-only |
| Cook Manager integration | Any HA temperature integration configured in Cook Manager; ThermoWorks Cloud is optional | Managed high/low targets, arm switches, and per-probe notifications |

In ThermoWorks Cloud mode, discovered measurement channels are prefilled when available. If discovery
is empty, click **Discover ThermoWorks probes** or select the sensor manually.
The card excludes alarm thresholds, fan setpoints, min/max readings, humidity,
battery and unrelated temperature sensors from automatic selection.
If the entity registry is not available in the browser, it uses the integration's
measurement metadata and generated channel ID patterns conservatively.

Choose target and notification helpers or click **+ create new helper**. Each
target helper must use the same unit as the associated probe. You can create the
card without either helper and use it as a temperature display.

### Cook Manager mode

![Cook Manager source showing the same chicken cook and managed alarms](images/cook-manager-example.png)

Switch the source to **Cook Manager integration**. ThermoWorks Cloud is optional
in this mode; the card works with whichever temperature integration Cook Manager
is using. The editor discovers the
manager's configured probes, even when their linked temperature sensor is from a
different HA integration. Pick one or more probes. The card resolves each
managed probe's gauge and controls via its rate-of-rise entity's
`temperature_entity` attribute and the Cook Manager device's entity
registry. It uses the documented `high_target`, `high_alarm`, `notifications`,
and, for ambient probes, `low_target` / `low_alarm` entities. Editing either
target also arms the corresponding alarm, as defined by Cook Manager. The
existing native ThermoWorks alarm markers and local helpers are not duplicated.
Missing or ambiguous association disables managed controls; a disconnected probe
is shown as not reporting rather than displaying a stale reading.

Both modes provide the same gauge and alarm/notification interface. This card
does not implement cook sessions, rate-of-rise charts, presets, or Cook Manager's
other settings. Use that backend to manage its own configuration. At the time
of this prerelease, Cook Manager is pre-alpha; verify alarm behavior on your
hardware before relying on it.

```yaml
type: custom:thermoworks-card
source: cook_manager
title: Cook Manager
channels:
  - sensor: sensor.example_gateway_ch_1_temperature
    cook_probe: sensor.example_grate_rate_of_rise
    name: Grate
  - sensor: sensor.example_gateway_ch_2_temperature
    cook_probe: sensor.example_breast_rate_of_rise
    name: Breast
```

`cook_probe` is the Cook Manager rate-of-rise entity ID (not the displayed
temperature). It disambiguates the managed probe when necessary; the editor
fills it automatically. Direct source configurations created before this update
continue to work without modification.

### YAML example (ThermoWorks Cloud)

Entity IDs in this example are placeholders. The integration uses a device key
and channel number rather than a fixed `thermoworks` prefix. Substitute the
actual IDs from your HA instance, or use the visual editor.

```yaml
type: custom:thermoworks-card
source: thermoworks_cloud
title: ThermoWorks RFX
columns: 3
channels:
  - sensor: sensor.example_gateway_ch_1_temperature
    name: Brisket
    target: input_number.rfx_brisket_target
    notify: input_boolean.rfx_brisket_notify
    min: 32
    max: 250
  - sensor: sensor.example_gateway_ch_2_temperature
    name: Grate
    target: input_number.rfx_grate_target
    notify: input_boolean.rfx_grate_notify
    min: 32
    max: 500
```

| Option | Required | Description |
| --- | --- | --- |
| `source` | No | `thermoworks_cloud` (default) or `cook_manager` |
| `channels[].cook_probe` | No | Manager-only linked rate-of-rise entity ID |
| `title` | No | Card title; use `false` to hide it |
| `columns` | No | Positive integer; defaults to automatic responsive layout |
| `channels` | Yes | At least one channel |
| `channels[].sensor` | Yes | Temperature sensor entity ID |
| `channels[].name` | No | Label; defaults to the HA entity name |
| `channels[].native_high` / `native_low` | No | Override native threshold sensor association, or `false` to hide that threshold |
| `channels[].target` | No | Local `input_number` target helper |
| `channels[].notify` | No | Local `input_boolean` notification helper |
| `channels[].min` / `max` | No | Gauge range, 32–500°F or 0–260°C by default |
| `channels[].enabled` | No | Use `false` to hide this channel |

## Native alarms

The integration exposes high and low alarm thresholds as temperature sensors,
with `enabled` and `alarming` attributes. The card automatically associates
matching channel entities and shows their numeric thresholds as labeled pills
and colored markers; disabled thresholds are labeled **off** and have no
marker. An active native alarm is highlighted. These are read-only settings,
not independent temperature gauges. Automatic association uses exact sibling
entity IDs or an integration-provided matching unique ID if available in the
entity registry. If entities have been renamed and the association is unclear,
choose the native high/low sensor explicitly in the visual editor rather than
guessing by device name.

The separately configured HA target shows the neutral tick and editable target
pill. Its bell controls the HA notification helper, **not** the native alarm.

## Notifications and cooking mode

In ThermoWorks Cloud mode, the target and bell control **local Home Assistant
helpers**, not ThermoWorks Cloud alarm settings. In Cook Manager mode the target
and bell use its managed entities instead; do not add the sample automation
for the same managed alarms. To send a notification when a probe crosses a target,
adapt the [sample automation](examples/thermoworks_notifications_automation.yaml)
and [sample helpers](examples/thermoworks_helpers.yaml) to your sensors and notify
service. The card does not silently create automations or send notifications.
A target changed below an already-hot probe does not itself trigger the
sample numeric-state automation.

ThermoWorks Cloud is a polling integration. Its default 30-minute scan interval
is often too slow while cooking; set a suitable interval in the integration
or use the optional [cook mode automation](examples/thermoworks_cook_mode.yaml)
to adjust the integration's scan interval helper only while cooking. The card
does not change it automatically. You may use your cook-mode helper as the
card's dashboard visibility condition. Data freshness depends on the hardware's
cloud transmission and integration polling; when available the gauge reading
has a last-telemetry tooltip. This card is not a food-safety alarm, and the
manufacturer's thermometer and app remain the source for real-time alarms.

## Compatibility and testing

The beta targets the temperature channel schema of
[thermoworks_cloud 0.2.1](https://github.com/a2hill/ha-thermoworks-cloud)
(including channel ID, failure status and telemetry timestamps where present).
RFX probes and gateway/wired probe support are determined by that integration.
Cook Manager compatibility is based on its 0.1.6 entity contracts (revision
`3ebd2ec`); the linked native temperature entity remains the measurement source.
The card does not attempt to aggregate internal RFX sensing points or control
accessories, native alarms or polling settings.

Entity discovery and browser rendering have passed automated tests in both
themes. Live RFX hardware and Home Assistant enrollment testing is next.

```sh
node --check thermoworks-card.js
node --test tests/card.test.cjs
```

The included synthetic browser fixture and optional Playwright smoke test can
also be run with Playwright installed: in one terminal start
`python -m http.server 8767 --bind 127.0.0.1`, then in another run
`node tests/browser-smoke.cjs`. Set `CHROMIUM_PATH` if using your own Chromium.
This regenerates the README screenshot from sample data.

## Credits

- [a2hill/ha-thermoworks-cloud](https://github.com/a2hill/ha-thermoworks-cloud)
  for the existing ThermoWorks Cloud integration and supported entity schema.
- [geofox784/ha-cook-manager](https://github.com/geofox784/ha-cook-manager)
  for its optional managed alarm entities. No Cook Manager frontend code is reused.
- [lyonsad/fireboard-card](https://github.com/lyonsad/fireboard-card)
  for the original gauge design, visual editor and helper controls (source
  revision `856f624`).
- MIT license. See [LICENSE](LICENSE).
