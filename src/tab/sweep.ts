import { SyncStorageKeys } from '~enums';
import { Features, type PruneConfig } from '~util/config';
import { getMatchingFilters } from '~util/filter';
import TabGrouper from './grouper';
import TabPruner from './pruner';
import { getLedger, rollLedger } from './ledger';
import {
	isWebUrl,
	parseUrl,
	resolveTabAge,
	type LivenessSource,
} from './liveness';
import {
	RECENCY_GRACE_MS,
	protectionReason,
	type ProtectionContext,
	type ProtectionReason,
} from './protection';
import type { UnclosedReason } from './unclosed';

const ONE_DAY_IN_MS = 24 * 60 * 60 * 1000;

/**
 * A threshold is expressed in days. Below one day a "stale" tab is really just
 * a tab you used this morning, so refuse to act on anything younger than this
 * no matter what a stored setting says.
 */
export const MIN_THRESHOLD_DAYS = 1;

export interface SweepFeatures {
	tabGroups: boolean;
	bookmarks: boolean;
}

/** Everything the planner needs, decoupled from chrome.storage. */
export interface SweepSettings {
	autoPrune: boolean;
	pruneThresholdDays: number;
	autoGroup: boolean;
	groupThresholdDays: number;
	groupName: string;
	autoGroupColor: string;
	lruEnabled: boolean;
	lruSize: number;
	lruDestination: 'group' | 'close';
	skipExemptPages: boolean;
	exemptPages: string[];
}

/**
 * A tab, flattened to the fields the planner reasons about. Built once per
 * sweep so that every decision below reads the same snapshot.
 */
export interface TabSnapshot {
	id: number;
	url: string;
	title: string;
	windowId: number;
	index: number;
	/** -1 when ungrouped. Zero is a real group id, never treat it as falsy. */
	groupId: number;
	pinned: boolean;
	active: boolean;
	audible: boolean;
	discarded: boolean;
	lastAccessedAt: number;
	ageMs: number;
	source: LivenessSource;
}

export interface SweepPlan {
	toClose: TabSnapshot[];
	toGroup: TabSnapshot[];
	skipped: Array<{ tab: TabSnapshot; reason: ProtectionReason }>;
	thresholds: { groupMs: number; pruneMs: number };
}

export interface SweepOutcome {
	closed: TabSnapshot[];
	grouped: TabSnapshot[];
	skipped: Array<{ tab: TabSnapshot; reason: ProtectionReason }>;
	plan: SweepPlan;
}

export interface SweepDeps {
	options: Record<string, any>;
	config: PruneConfig;
	grouper: TabGrouper;
	pruner: TabPruner;
	now?: number;
}

function toPositiveDays(value: unknown, fallback: number): number {
	const days = Number(value);
	if (!Number.isFinite(days) || days <= 0) return fallback;
	return Math.max(MIN_THRESHOLD_DAYS, days);
}

export function readSweepSettings(options: Record<string, any>): SweepSettings {
	const exemptPages = options[SyncStorageKeys.EXEMPT_PAGES];
	const destination = options[SyncStorageKeys.TAB_LRU_DESTINATION];

	return {
		autoPrune: !!options[SyncStorageKeys.AUTO_PRUNE],
		pruneThresholdDays: toPositiveDays(
			options[SyncStorageKeys.AUTO_PRUNE_THRESHOLD],
			7,
		),
		autoGroup: !!options[SyncStorageKeys.AUTO_GROUP],
		groupThresholdDays: toPositiveDays(
			options[SyncStorageKeys.AUTO_GROUP_THRESHOLD],
			2,
		),
		groupName:
			typeof options[SyncStorageKeys.AUTO_GROUP_NAME] === 'string'
				? (options[SyncStorageKeys.AUTO_GROUP_NAME] as string)
				: '🕒 old tabs',
		autoGroupColor: 'yellow',
		lruEnabled: !!options[SyncStorageKeys.TAB_LRU_ENABLED],
		lruSize: Math.max(1, Number(options[SyncStorageKeys.TAB_LRU_SIZE]) || 16),
		lruDestination: destination === 'close' ? 'close' : 'group',
		skipExemptPages: !!options[SyncStorageKeys.SKIP_EXEMPT_PAGES],
		exemptPages: Array.isArray(exemptPages)
			? exemptPages.filter((entry): entry is string => typeof entry === 'string')
			: [],
	};
}

/**
 * The user's allowlist, as a predicate that never throws. A malformed entry
 * must protect nothing rather than abort the whole sweep.
 */
export function buildExemptMatcher(
	settings: SweepSettings,
): (url: string) => boolean {
	if (!settings.skipExemptPages) return () => false;

	const filters = settings.exemptPages.filter((entry) => entry.trim().length > 0);
	if (filters.length === 0) return () => false;

	return (url: string) => {
		const parsed = parseUrl(url);
		if (!parsed) return false;
		try {
			return getMatchingFilters(parsed, filters).length > 0;
		} catch (error) {
			console.debug('exemption matcher failed for', url, error);
			return false;
		}
	};
}

export function buildSnapshots(
	tabs: chrome.tabs.Tab[],
	ledger: Record<string, { at: number; url?: string }>,
	now: number,
): TabSnapshot[] {
	return (Array.isArray(tabs) ? tabs : [])
		.filter((tab) => tab.id !== undefined)
		.map((tab) => {
			const age = resolveTabAge(tab, ledger[String(tab.id)]?.at, now);
			return {
				id: tab.id as number,
				url: tab.url ?? '',
				title: tab.title ?? '',
				windowId: tab.windowId ?? -1,
				index: tab.index ?? 0,
				groupId: typeof tab.groupId === 'number' ? tab.groupId : -1,
				pinned: !!tab.pinned,
				active: !!tab.active,
				audible: !!tab.audible,
				discarded: !!tab.discarded,
				lastAccessedAt: age.at,
				ageMs: age.ageMs,
				source: age.source,
			};
		});
}

export function activeTabIds(tabs: chrome.tabs.Tab[]): Set<number> {
	const ids = new Set<number>();
	for (const tab of tabs) {
		if (tab.active && tab.id !== undefined) ids.add(tab.id);
	}
	return ids;
}

function asChromeTab(snapshot: TabSnapshot): chrome.tabs.Tab {
	// The destructive helpers re-read the live tab by id; this shape is only
	// carried through to them so their signatures stay chrome.tabs.Tab based.
	return {
		id: snapshot.id,
		url: snapshot.url,
		title: snapshot.title,
		windowId: snapshot.windowId,
		index: snapshot.index,
		groupId: snapshot.groupId,
		pinned: snapshot.pinned,
		active: snapshot.active,
		audible: snapshot.audible,
		discarded: snapshot.discarded,
	} as chrome.tabs.Tab;
}

function byAgeDescending(a: TabSnapshot, b: TabSnapshot) {
	return b.ageMs - a.ageMs;
}

/**
 * Decide, with no I/O, which tabs may be grouped and which may be closed.
 *
 * Every candidate passes through `protectionReason` first, so the rules that
 * keep the user's working tabs alive are applied once, here, rather than
 * repeated (and forgotten) in each caller.
 */
export function planSweep(
	snapshots: TabSnapshot[],
	settings: SweepSettings,
	ctx: ProtectionContext,
	features: SweepFeatures,
): SweepPlan {
	const groupMs = Math.max(
		MIN_THRESHOLD_DAYS,
		settings.groupThresholdDays,
	) * ONE_DAY_IN_MS;
	// Grouping must happen before closing, so a prune threshold below the group
	// threshold would close tabs that were never given a chance to be grouped.
	const pruneMs = Math.max(
		groupMs,
		Math.max(MIN_THRESHOLD_DAYS, settings.pruneThresholdDays) * ONE_DAY_IN_MS,
	);

	const skipped: SweepPlan['skipped'] = [];
	const eligible: TabSnapshot[] = [];

	for (const tab of snapshots) {
		const reason = protectionReason(asChromeTab(tab), {
			at: tab.lastAccessedAt,
			source: tab.source,
			ageMs: tab.ageMs,
		}, ctx);

		if (reason) {
			skipped.push({ tab, reason });
			continue;
		}
		eligible.push(tab);
	}

	const toGroup: TabSnapshot[] = [];
	const toClose: TabSnapshot[] = [];
	const groupedIds = new Set<number>();
	const closedIds = new Set<number>();

	const groupTabs = settings.autoGroup && features.tabGroups;
	const pruneTabs = settings.autoPrune;

	// 1. Nothing is closed before it has had its turn in the group, so the group
	//    pass runs first and owns every tab that crosses the group threshold.
	if (groupTabs) {
		for (const tab of eligible) {
			if (tab.groupId >= 0) continue;
			if (tab.ageMs < groupMs) continue;
			if (tab.ageMs >= pruneMs && pruneTabs) continue;
			toGroup.push(tab);
			groupedIds.add(tab.id);
		}
	}

	// 2. Close what is genuinely past the prune threshold. Tabs already in the
	//    managed group are fair game; tabs in any other group never reach here.
	if (pruneTabs) {
		for (const tab of eligible) {
			if (closedIds.has(tab.id) || groupedIds.has(tab.id)) continue;
			const inManagedGroup = tab.groupId >= 0 && ctx.managedGroupIds.has(tab.groupId);
			if (tab.groupId >= 0 && !inManagedGroup) continue;
			if (tab.ageMs < pruneMs) continue;
			toClose.push(tab);
			closedIds.add(tab.id);
		}
	}

	// 3. The visible-tab limit is enforced per window, because a limit is about
	//    what you can see in one window.
	if (settings.lruEnabled) {
		const perWindow = new Map<number, TabSnapshot[]>();
		for (const tab of eligible) {
			if (tab.groupId >= 0) continue;
			const bucket = perWindow.get(tab.windowId) ?? [];
			bucket.push(tab);
			perWindow.set(tab.windowId, bucket);
		}

		const destination =
			settings.lruDestination === 'group' && !features.tabGroups
				? 'close'
				: settings.lruDestination;

		for (const bucket of perWindow.values()) {
			const newest = new Set(
				[...bucket]
					.sort((a, b) => a.ageMs - b.ageMs)
					.slice(0, settings.lruSize)
					.map((tab) => tab.id),
			);

			const excess = bucket
				.filter((tab) => !newest.has(tab.id))
				.sort(byAgeDescending);

			for (const tab of excess) {
				if (closedIds.has(tab.id) || groupedIds.has(tab.id)) continue;
				if (destination === 'close') {
					toClose.push(tab);
					closedIds.add(tab.id);
				} else {
					toGroup.push(tab);
					groupedIds.add(tab.id);
				}
			}
		}
	}

	toClose.sort(byAgeDescending);
	toGroup.sort(byAgeDescending);

	return {
		toClose,
		toGroup,
		skipped,
		thresholds: { groupMs, pruneMs },
	};
}

/**
 * Re-check one tab against the live browser at the moment of acting on it. A
 * planner snapshot can be seconds old; between planning and acting the user may
 * have switched to the tab, pinned it, started playing audio in it, or moved it
 * somewhere deliberate.
 */
export async function verifyStillSafe(
	snapshot: TabSnapshot,
	ctx: ProtectionContext,
	ledger: Record<string, { at: number; url?: string }>,
	now: number,
): Promise<boolean> {
	let live: chrome.tabs.Tab;
	try {
		live = await chrome.tabs.get(snapshot.id);
	} catch (error) {
		// Gone already: nothing to do.
		return false;
	}

	if (live.id === undefined) return false;
	if (live.url !== snapshot.url) return false;
	if (!isWebUrl(live.url)) return false;
	if (live.pinned || live.audible || live.active) return false;
	if (ctx.activeTabIds.has(live.id)) return false;
	if (live.groupId !== snapshot.groupId) return false;

	const age = resolveTabAge(live, ledger[String(live.id)]?.at, now);
	return protectionReason(live, age, ctx) === null;
}

export async function findManagedGroupIds(
	groupName: string,
	features: SweepFeatures,
): Promise<Set<number>> {
	const ids = new Set<number>();
	if (!features.tabGroups) return ids;
	if (typeof chrome.tabGroups?.query !== 'function') return ids;

	try {
		const groups = await chrome.tabGroups.query({});
		for (const group of groups) {
			if (group.title === groupName) ids.add(group.id);
		}
	} catch (error) {
		console.debug('unable to read tab groups', error);
	}
	return ids;
}

// A second sweep must never start while the first is still closing tabs: two
// overlapping rounds would re-plan against stale snapshots.
let inFlight: Promise<SweepOutcome | null> | null = null;

export async function runSweep(deps: SweepDeps): Promise<SweepOutcome | null> {
	if (inFlight) {
		console.debug('a sweep is already running, skipping this round');
		return inFlight;
	}

	inFlight = executeSweep(deps);
	try {
		return await inFlight;
	} finally {
		inFlight = null;
	}
}

export function resetSweepForTests() {
	inFlight = null;
}

async function executeSweep(deps: SweepDeps): Promise<SweepOutcome | null> {
	const now = deps.now ?? Date.now();
	const settings = readSweepSettings(deps.options);
	const features: SweepFeatures = {
		tabGroups: deps.config.featureSupported(Features.TabGroups),
		bookmarks: deps.config.featureSupported(Features.Bookmarks),
	};

	if (!settings.autoPrune && !settings.autoGroup && !settings.lruEnabled) {
		return null;
	}

	let tabs: chrome.tabs.Tab[] = [];
	try {
		tabs = await chrome.tabs.query({});
	} catch (error) {
		console.debug('unable to read open tabs', error);
		return null;
	}

	const ledger = await getLedger();
	const managedGroupIds = await findManagedGroupIds(settings.groupName, features);
	const snapshots = buildSnapshots(tabs, ledger, now);

	const ctx: ProtectionContext = {
		now,
		graceMs: RECENCY_GRACE_MS,
		exempt: buildExemptMatcher(settings),
		managedGroupIds,
		activeTabIds: activeTabIds(tabs),
	};

	const plan = planSweep(snapshots, settings, ctx, features);

	console.debug('sweep plan', {
		close: plan.toClose.map((tab) => tab.url),
		group: plan.toGroup.map((tab) => tab.url),
		skipped: plan.skipped.map((entry) => [entry.tab.url, entry.reason]),
	});

	const verify = (live: chrome.tabs.Tab) => {
		// The pruner hands back the freshly read tab; rebuild the snapshot fields
		// that must still line up with what we planned.
		const planned = snapshots.find((candidate) => candidate.id === live.id);
		if (!planned) return false;
		if (live.url !== planned.url) return false;
		if (live.pinned || live.audible || live.active) return false;
		const age = resolveTabAge(live, ledger[String(live.id)]?.at, now);
		return protectionReason(live, age, ctx) === null;
	};

	const reason: UnclosedReason = 'stale';

	if (plan.toGroup.length > 0 && features.tabGroups) {
		const okGroup = [];
		for (const snapshot of plan.toGroup) {
			if (await verifyStillSafe(snapshot, ctx, ledger, now)) okGroup.push(snapshot);
		}
		if (okGroup.length > 0) {
			await deps.grouper.groupTabs(okGroup.map(asChromeTab), {
				title: settings.groupName,
				color: settings.autoGroupColor,
				collapsed: true,
			}, { verify });
		}
	}

	if (plan.toClose.length > 0) {
		const okClose = [];
		for (const snapshot of plan.toClose) {
			if (await verifyStillSafe(snapshot, ctx, ledger, now)) okClose.push(snapshot);
		}
		if (okClose.length > 0) {
			await deps.pruner.pruneTabs(okClose.map(asChromeTab), { reason, verify });
		}
	}

	console.debug('sweep finished');

	// Drop bookkeeping for tabs that no longer exist.
	try {
		const remaining = await chrome.tabs.query({});
		const openIds = new Set<number>();
		for (const tab of remaining) {
			if (tab.id !== undefined) openIds.add(tab.id);
		}
		await rollLedger(openIds);
	} catch (error) {
		console.debug('unable to roll the ledger', error);
	}

	return {
		closed: plan.toClose,
		grouped: plan.toGroup,
		skipped: plan.skipped,
		plan,
	};
}
