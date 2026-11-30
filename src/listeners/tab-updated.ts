import { config, Features } from '~util/config';
import { SyncStorageKeys } from '~enums';
import TabDeduplicator from '~tab/deduplicator';
import { recordTabVisit } from '~tab/ledger';
import { findManagedGroupIds } from '~tab/sweep';
import { buildUrlMatcher, getSuspendPageRedirectUrl, tabExemptionsApply } from '~tab/util';
import { getSyncStorage } from '~util/storage';

/**
 * A tab loaded or navigated.
 *
 * This used to construct a tracker, rewrite the whole URL keyed map, and run the
 * visible-tab limit sweep on every navigation. All of that now lives in the
 * one-minute age check; what is left here is the work that genuinely belongs to
 * a navigation: record that the user used the tab, apply productivity mode, and
 * deduplicate.
 */
export const createListener = (tabLock: Set<number>) => {
	return async (
		_tabId: number,
		changeInfo: { status?: string; url?: string },
		tab: chrome.tabs.Tab,
	) => {
		try {
			const hasUrlChange = typeof changeInfo.url === 'string' && changeInfo.url.length > 0;
			const completed = changeInfo.status === 'complete';

			if (!completed && !hasUrlChange) return;
			if (tab?.id === undefined) return;

			// A completed load in the tab the user is looking at is a use.
			if (completed && tab.active) {
				await recordTabVisit(tab);
			}

			const options = await getSyncStorage();

			if (tabExemptionsApply(options, tab)) {
				return;
			}

			if (options[SyncStorageKeys.PRODUCTIVITY_MODE_ENABLED] && tab.url) {
				const url = getSuspendPageRedirectUrl(
					tab,
					options[SyncStorageKeys.PRODUCTIVITY_SUSPEND_DOMAINS],
					options[SyncStorageKeys.PRODUCTIVITY_SUSPEND_EXEMPTIONS],
				);

				if (url) {
					chrome.tabs.update(tab.id, { url });
					return;
				}
			}

			if (!options[SyncStorageKeys.AUTO_DEDUPLICATE]) return;

			const openTabs = await chrome.tabs.query({});

			// The age sweep parks stale tabs in a collapsed group, so dedupe has
			// to know which group that is: a survivor parked in it must come back
			// out before it can be moved into view.
			const managedGroupIds = await findManagedGroupIds(
				options[SyncStorageKeys.AUTO_GROUP_NAME],
				{
					tabGroups: config.featureSupported(Features.TabGroups),
					bookmarks: config.featureSupported(Features.Bookmarks),
				},
			);

			const deduplicator = new TabDeduplicator(
				tabLock,
				config.featureSupported(Features.TabHighlighting),
				options[SyncStorageKeys.AUTO_DEDUPLICATE_CLOSE],
				options[SyncStorageKeys.DEDUPLICATE_ACROSS_CONTAINERS],
				{
					isExempt: buildUrlMatcher(options[SyncStorageKeys.DEDUPE_EXEMPT_PAGES]),
					managedGroupIds,
				},
			);

			await deduplicator.deduplicateTab(tab, openTabs);
		} catch (error) {
			console.error('unable to handle a tab update', error);
		}
	};
};