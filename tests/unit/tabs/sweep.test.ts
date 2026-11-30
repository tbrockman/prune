import { assert } from 'chai';

import {
	MIN_THRESHOLD_DAYS,
	activeTabIds,
	buildSnapshots,
	planSweep,
	readSweepSettings,
	type SweepFeatures,
	type SweepSettings,
	type TabSnapshot,
} from '../../../src/tab/sweep';
import { buildProtectionContext } from '../../../src/tab/protection';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let nextId = 100;

function snap(overrides: Partial<TabSnapshot> = {}): TabSnapshot {
	const id = overrides.id ?? nextId++;
	return {
		id,
		url: 'https://example.com/' + id,
		title: 'tab ' + id,
		windowId: 1,
		index: 0,
		groupId: -1,
		pinned: false,
		active: false,
		audible: false,
		discarded: false,
		lastAccessedAt: Date.now() - (overrides.ageMs ?? 0),
		ageMs: 0,
		source: 'browser',
		...overrides,
	};
}

function settings(overrides: Partial<SweepSettings> = {}): SweepSettings {
	return {
		autoPrune: true,
		pruneThresholdDays: 7,
		autoGroup: true,
		groupThresholdDays: 2,
		groupName: '🕒 old tabs',
		autoGroupColor: 'yellow',
		lruEnabled: false,
		lruSize: 16,
		lruDestination: 'group',
		skipExemptPages: false,
		exemptPages: [],
		...overrides,
	};
}

const FEATURES: SweepFeatures = { tabGroups: true, bookmarks: true };

function context(overrides = {}) {
	return buildProtectionContext({ now: Date.now(), ...overrides });
}

const ids = (tabs: TabSnapshot[]) => tabs.map((tab) => tab.id).sort((a, b) => a - b);

describe('sweep planner', () => {
	describe('the reported bug: several tabs of the same site', () => {
		it('never selects the tab the user used recently, only the stale ones', () => {
			// Five tabs on one site. Four were opened a month ago and never
			// touched again; one was used two minutes ago.
			const reused = snap({ url: 'https://github.com/issues/1', ageMs: 2 * MINUTE });
			const stale = [2, 3, 4, 5].map((n) =>
				snap({ url: 'https://github.com/issues/' + n, ageMs: 30 * DAY }),
			);

			const plan = planSweep([reused, ...stale], settings(), context(), FEATURES);

			assert.deepEqual(ids(plan.toClose), ids(stale));
			assert.notInclude(ids(plan.toClose), reused.id);
			assert.notInclude(ids(plan.toGroup), reused.id);
			assert.equal(
				plan.skipped.find((entry) => entry.tab.id === reused.id)?.reason,
				'recently-used',
			);
		});

		it('keeps the active tab out of the plan however old it is', () => {
			const focused = snap({ ageMs: 90 * DAY, active: true });
			const other = snap({ ageMs: 30 * DAY });

			const plan = planSweep([focused, other], settings(), context({ activeTabIds: new Set([focused.id]) }), FEATURES);

			assert.deepEqual(ids(plan.toClose), [other.id]);
			assert.equal(
				plan.skipped.find((entry) => entry.tab.id === focused.id)?.reason,
				'active',
			);
		});

		it('keeps a pinned tab out of the plan', () => {
			const pinned = snap({ ageMs: 90 * DAY, pinned: true });
			const plan = planSweep([pinned], settings(), context(), FEATURES);

			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.skipped[0].reason, 'pinned');
		});

		it('keeps a tab playing audio out of the plan', () => {
			const playing = snap({ ageMs: 90 * DAY, audible: true });
			const plan = planSweep([playing], settings(), context(), FEATURES);

			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.skipped[0].reason, 'audible');
		});

		it('keeps a tab the user grouped out of the plan', () => {
			const grouped = snap({ ageMs: 90 * DAY, groupId: 4 });
			const plan = planSweep([grouped], settings(), context(), FEATURES);

			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.toGroup.length, 0);
			assert.equal(plan.skipped[0].reason, 'user-group');
		});

		it('treats group id 0 as a real group', () => {
			const grouped = snap({ ageMs: 90 * DAY, groupId: 0 });
			const plan = planSweep([grouped], settings(), context(), FEATURES);

			assert.equal(plan.toClose.length, 0);
		});

		it('keeps an allowlisted page out of the plan', () => {
			const allowlisted = snap({ url: 'https://docs.google.com/x', ageMs: 90 * DAY });
			const plan = planSweep(
				[allowlisted],
				settings(),
				context({ exempt: (url) => url.includes('docs.google') }),
				FEATURES,
			);

			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.skipped[0].reason, 'exempt');
		});

		it('keeps browser surfaces out of the plan', () => {
			const internal = snap({ url: 'chrome://settings', ageMs: 90 * DAY });
			const plan = planSweep([internal], settings(), context(), FEATURES);

			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.skipped[0].reason, 'unsupported-scheme');
		});
	});

	describe('thresholds', () => {
		it('clamps a zero-day threshold to the floor instead of closing everything', () => {
			const justUsed = snap({ ageMs: HOUR });

			const plan = planSweep(
				[justUsed],
				settings({ pruneThresholdDays: 0, groupThresholdDays: 0 }),
				context(),
				FEATURES,
			);

			assert.equal(MIN_THRESHOLD_DAYS, 1);
			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.toGroup.length, 0);
		});

		it('never prunes before the group threshold', () => {
			const threeDays = snap({ ageMs: 3 * DAY });

			const plan = planSweep(
				[threeDays],
				settings({ pruneThresholdDays: 2, groupThresholdDays: 7 }),
				context(),
				FEATURES,
			);

			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.toGroup.length, 0);
		});

		it('groups what is past the group threshold', () => {
			const fiveDays = snap({ ageMs: 5 * DAY });
			const plan = planSweep([fiveDays], settings(), context(), FEATURES);

			assert.deepEqual(ids(plan.toGroup), [fiveDays.id]);
			assert.equal(plan.toClose.length, 0);
		});

		it('closes, rather than groups, a tab already past the prune threshold', () => {
			const tenDays = snap({ ageMs: 10 * DAY });
			const plan = planSweep([tenDays], settings(), context(), FEATURES);

			assert.deepEqual(ids(plan.toClose), [tenDays.id]);
			assert.equal(plan.toGroup.length, 0);
		});

		it('closes a tab that prune itself already grouped, once it is old enough', () => {
			const managed = snap({ ageMs: 10 * DAY, groupId: 3 });
			const plan = planSweep(
				[managed],
				settings(),
				context({ managedGroupIds: new Set([3]) }),
				FEATURES,
			);

			assert.deepEqual(ids(plan.toClose), [managed.id]);
		});

		it('never plans the same tab for both actions', () => {
			const tabs = [snap({ ageMs: 5 * DAY }), snap({ ageMs: 10 * DAY })];
			const plan = planSweep(tabs, settings(), context(), FEATURES);

			const overlap = ids(plan.toClose).filter((id) => ids(plan.toGroup).includes(id));
			assert.deepEqual(overlap, []);
		});

		it('does nothing when every feature is off', () => {
			const plan = planSweep(
				[snap({ ageMs: 30 * DAY })],
				settings({ autoPrune: false, autoGroup: false }),
				context(),
				FEATURES,
			);

			assert.equal(plan.toClose.length, 0);
			assert.equal(plan.toGroup.length, 0);
		});

		it('does not group when tab groups are unsupported', () => {
			const fiveDays = snap({ ageMs: 5 * DAY });
			const plan = planSweep([fiveDays], settings(), context(), {
				tabGroups: false,
				bookmarks: false,
			});

			assert.equal(plan.toGroup.length, 0);
			assert.equal(plan.toClose.length, 0);
		});
	});

	describe('visible tab limit', () => {
		it('keeps the most recent tabs and plans the rest, per window', () => {
			const tabs = [
				snap({ id: 1, ageMs: 1 * HOUR }),
				snap({ id: 2, ageMs: 2 * HOUR }),
				snap({ id: 3, ageMs: 3 * HOUR }),
				snap({ id: 4, ageMs: 4 * HOUR }),
			];

			const plan = planSweep(
				tabs,
				settings({ autoPrune: false, autoGroup: false, lruEnabled: true, lruSize: 2 }),
				context(),
				FEATURES,
			);

			assert.deepEqual(ids(plan.toGroup), [3, 4]);
		});

		it('counts each window separately', () => {
			const tabs = [
				snap({ id: 1, windowId: 1, ageMs: 1 * HOUR }),
				snap({ id: 2, windowId: 2, ageMs: 2 * HOUR }),
				snap({ id: 3, windowId: 1, ageMs: 3 * HOUR }),
				snap({ id: 4, windowId: 2, ageMs: 4 * HOUR }),
			];

			const plan = planSweep(
				tabs,
				settings({ autoPrune: false, autoGroup: false, lruEnabled: true, lruSize: 1 }),
				context(),
				FEATURES,
			);

			// One kept per window: the newest in each, so 3 and 4 go.
			assert.deepEqual(ids(plan.toGroup), [3, 4]);
		});

		it('falls back to closing when tab groups are unsupported', () => {
			const tabs = [
				snap({ id: 1, ageMs: 1 * HOUR }),
				snap({ id: 2, ageMs: 2 * HOUR }),
			];

			const plan = planSweep(
				tabs,
				settings({ autoPrune: false, autoGroup: false, lruEnabled: true, lruSize: 1 }),
				context(),
				{ tabGroups: false, bookmarks: false },
			);

			assert.deepEqual(ids(plan.toClose), [2]);
		});

		it('never touches a protected tab to satisfy the limit', () => {
			const tabs = [
				snap({ id: 1, ageMs: 1 * HOUR }),
				snap({ id: 2, ageMs: 2 * HOUR }),
				snap({ id: 3, ageMs: 90 * DAY, pinned: true }),
			];

			const plan = planSweep(
				tabs,
				settings({ autoPrune: false, autoGroup: false, lruEnabled: true, lruSize: 1 }),
				context(),
				FEATURES,
			);

			assert.deepEqual(ids(plan.toGroup), [2]);
			assert.notInclude(ids(plan.toGroup), 3);
		});
	});

	describe('settings', () => {
		it('reads thresholds and clamps them to the floor', () => {
			const parsed = readSweepSettings({
				'auto-prune': true,
				'prune-threshold': 0,
				'auto-group': true,
				'auto-group-threshold': 3,
				'auto-group-name': 'old',
				'tab-lru-enabled': false,
				'tab-lru-size': 8,
				'tab-lru-destination': 'close',
				'skip-exempt-pages': true,
				'exempt-pages': ['a', 2, 'b'],
			});

			assert.equal(parsed.pruneThresholdDays, 7); // invalid 0 falls back to the default
			assert.equal(parsed.groupThresholdDays, 3);
			assert.equal(parsed.groupName, 'old');
			assert.equal(parsed.lruDestination, 'close');
			assert.equal(parsed.lruSize, 8);
			assert.deepEqual(parsed.exemptPages, ['a', 'b']);
		});

		it('falls back to defaults for a missing setting', () => {
			const parsed = readSweepSettings({});

			assert.equal(parsed.autoPrune, false);
			assert.equal(parsed.pruneThresholdDays, 7);
			assert.equal(parsed.groupThresholdDays, 2);
			assert.equal(parsed.groupName, '🕒 old tabs');
		});
	});

	describe('snapshots', () => {
		it('uses the browser timestamp when there is one', () => {
			const now = Date.now();
			const [built] = buildSnapshots(
				[{ id: 1, url: 'https://a.example', lastAccessed: now - HOUR } as chrome.tabs.Tab],
				{},
				now,
			);

			assert.equal(built.source, 'browser');
			assert.equal(built.ageMs, HOUR);
		});

		it('falls back to the ledger without a browser timestamp', () => {
			const now = Date.now();
			const [built] = buildSnapshots(
				[{ id: 1, url: 'https://a.example' } as chrome.tabs.Tab],
				{ '1': { at: now - 2 * HOUR } },
				now,
			);

			assert.equal(built.source, 'ledger');
			assert.equal(built.ageMs, 2 * HOUR);
		});

		it('treats a tab it has never seen as brand new', () => {
			const now = Date.now();
			const [built] = buildSnapshots(
				[{ id: 1, url: 'https://a.example' } as chrome.tabs.Tab],
				{},
				now,
			);

			assert.equal(built.source, 'first-seen');
			assert.equal(built.ageMs, 0);
		});

		it('gives two tabs on the same site independent ages', () => {
			const now = Date.now();
			const built = buildSnapshots(
				[
					{ id: 1, url: 'https://a.example/one', lastAccessed: now - 30 * DAY } as chrome.tabs.Tab,
					{ id: 2, url: 'https://a.example/two', lastAccessed: now - MINUTE } as chrome.tabs.Tab,
				],
				{},
				now,
			);

			assert.notEqual(built[0].ageMs, built[1].ageMs);
		});
	});

	describe('active tabs', () => {
		it('collects the active tab of every window', () => {
			const active = activeTabIds([
				{ id: 1, active: true, windowId: 1 } as chrome.tabs.Tab,
				{ id: 2, active: false, windowId: 1 } as chrome.tabs.Tab,
				{ id: 3, active: true, windowId: 2 } as chrome.tabs.Tab,
			]);

			assert.deepEqual([...active].sort(), [1, 3]);
		});
	});
});
