import '@plasmohq/messaging/background';

import { initLogging } from '~util';
import { TAB_AGE_ALARM_NAME } from '~constants';
import { createListener as createCommandListener } from '~listeners/command';
import { createListener as createExtensionInstalledListener } from '~listeners/extension-installed';
import { createListener as createFilterExemptionAlarm } from '~listeners/filter-exemption-alarm';
import { createListener as createTabAgeAlarmListener } from '~listeners/tab-age-alarm';
import { createListener as createTabFocusedListener } from '~listeners/tab-focused';
import { createListener as createTabUpdatedListener } from '~listeners/tab-updated';
import { registerLifecycleListeners } from '~listeners/lifecycle';

initLogging();

// In-memory only. A service worker restart clears it, which is why nothing
// relies on it for correctness: it just keeps one tab from being deduplicated
// twice in the same tick.
const tabLock = new Set<number>();

// Every listener has to be registered synchronously at the top level of the
// worker, or it is silently lost when the worker is restarted.
const installed = createExtensionInstalledListener();
const filterExemptionAlarm = createFilterExemptionAlarm();
const tabAgeAlarm = createTabAgeAlarmListener();
const tabUpdated = createTabUpdatedListener(tabLock);
const tabActivated = createTabFocusedListener();
const command = createCommandListener();

chrome.runtime.onInstalled.addListener(installed);

// Created on every worker start; chrome.alarms.create is idempotent for an
// existing name, so this keeps the one-minute check alive across restarts.
chrome.alarms.create(TAB_AGE_ALARM_NAME, { periodInMinutes: 1 });

chrome.alarms.onAlarm.addListener(filterExemptionAlarm);
chrome.alarms.onAlarm.addListener(tabAgeAlarm);
chrome.tabs.onUpdated.addListener(tabUpdated);
chrome.tabs.onActivated.addListener(tabActivated);
chrome.commands.onCommand.addListener(command);

// onCreated, onReplaced, windows.onFocusChanged, runtime.onStartup: the events
// the old tracker never listened to.
registerLifecycleListeners();
