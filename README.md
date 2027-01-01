# ThermoWorks Probes Card

[![Validate](https://github.com/lyonsad/thermoworks-card/actions/workflows/validate.yaml/badge.svg)](https://github.com/lyonsad/thermoworks-card/actions/workflows/validate.yaml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Home Assistant dashboard card for ThermoWorks RFX and other temperature
probes exposed by the [ThermoWorks Cloud integration](https://github.com/a2hill/ha-thermoworks-cloud).
See your cooking temperatures, edit local targets, and toggle Home Assistant
notifications, all in one place. Based on the [FireBoard Probes Card](https://github.com/lyonsad/fireboard-card).

![ThermoWorks Probes Card with five simulated temperature channels in a dark theme](images/thermoworks-card-example.png)

*Preview with synthetic data, not a live RFX hardware capture.*

## Features

- Circular temperature gauges that use your Home Assistant light/dark theme.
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
The ThermoWorks Cloud integration provides the hardware support and telemetry.

## Install

### Prerequisite

Install [ThermoWorks Cloud](https://github.com/a2hill/ha-thermoworks-cloud)
by a2hill and add an integration entry with your API key. Verify your RFX
temperature entities appear under **Settings → Devices & services**. Follow that
integration's instructions for supported hardware and scan intervals.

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

Dashboard → Edit → Add Card → search **ThermoWorks Probes Card**.
Discovered measurement channels are prefilled when available. If discovery
is empty, click **Discover ThermoWorks probes** or select the sensor manually.
The card excludes alarm thresholds, fan setpoints, min/max readings, humidity,
battery and unrelated temperature sensors from automatic selection.
If the entity registry is not available in the browser, it uses the integration's
measurement metadata and generated channel ID patterns conservatively.

Choose target and notification helpers or click **+ create new helper**. Each
target helper must use the same unit as the associated probe. You can create the
card without either helper and use it as a temperature display.

### YAML example

Entity IDs in this example are placeholders. The integration uses a device key
and channel number rather than a fixed `thermoworks` prefix. Substitute the
actual IDs from your HA instance, or use the visual editor.

```yaml
type: custom:thermoworks-card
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

The target and bell control **local Home Assistant helpers**, not ThermoWorks
Cloud alarm settings. To send a notification when a probe crosses a target,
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

The first beta targets the temperature channel schema of
[thermoworks_cloud 0.2.1](https://github.com/a2hill/ha-thermoworks-cloud)
(including channel ID, failure status and telemetry timestamps where present).
RFX probes and gateway/wired probe support are determined by that integration.
The card does not attempt to aggregate internal RFX sensing points or control
accessories, native alarms or polling settings.

Tested with synthetic entity registry fixtures and browser rendering in both
themes; real RFX hardware and Home Assistant enrollment are pending.
No household data or live credentials are included.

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
- [lyonsad/fireboard-card](https://github.com/lyonsad/fireboard-card)
  for the original gauge design, visual editor and helper controls (source
  revision `856f624`).
- MIT license. See [LICENSE](LICENSE).
