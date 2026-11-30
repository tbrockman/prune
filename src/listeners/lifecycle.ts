import TabGrouper from '~tab/grouper';
import TabPruner from '~tab/pruner';
import TabBookmarker from '~tab/bookmarker';
import { recordTabVisit, recordTabVisits } from '~tab/ledger';
import { runSweep } from '~tab/sweep';
import { SyncStorageKeys } from '~enums';
import { Features, config, type PruneConfig } from '~util/config';
import { getSyncStorage } from '~util/storage';

/**
 * The tab lifecycle events the old version never listened to.
 *
 * The previous tracker only refreshed a timestamp on tabs.onActivated, which
 * does not fire when you return to a window you already had focused, nor when a
 * tab stays open in the foreground. A tab could therefore age out while it was
 * the one on screen. Recording on focus, on creation and on replacement means
 * "last used" now tracks what actually happened.
 */

/** A tab we have just seen created: as new as anything gets. */
export const createCreatedListener = () => {
	return async (tab: chrome.tabs.Tab) => {
		await recordTabVisit(tab);
	};
};

/**
 * A new id inheriting an old tab (prerender activation, discard/restore). Treat
 * it as used now rather than letting it inherit a stranger's age.
 */
export const createReplacedListener = () => {
	return async (addedTabId: number) => {
		try {
			const tab = await chrome.tabs.get(addedTabId);
			await recordTabVisit(tab);
		} catch (error) {
			console.debug('unable to record the replacing tab', error);
		}
	};
};

/**
 * Coming back to the browser is using the tab. tabs.onActivated does not fire
 * for this, which is precisely how a tab in front of the user used to be
 * mistaken for an abandoned one.
 */
export const createWindowFocusListener = () => {
	return async (windowId: number) => {
		if (windowId === chrome.windows.WINDOW_ID_NONE) return;

		try {
			const [tab] = await chrome.tabs.query({ active: true, windowId });
			if (tab) await recordTabVisit(tab);
		} catch (error) {
			console.debug('unable to record the focused tab', error);
		}
	};
};

/**
 * On startup every tab is restored at once. Seed them as first-seen so a
 * session restore is never mistaken for a pile of abandoned tabs.
 */
export const createStartupListener = () => {
	return async () => {
		try {
			const tabs = await chrome.tabs.query({});
			await recordTabVisits(tabs);
		} catch (error) {
			console.debug('unable to seed the tab ledger on startup', error);
		}
	};
};

/** Run one age check as soon as the extension is installed or updated. */
export const runInstallSweep = async (pruneConfig: PruneConfig = config) => {
	{
		try {
			const options = await getSyncStorage();
			const grouper = new TabGrouper(pruneConfig.featureSupported(Features.TabGroups));
			const bookmarker = new TabBookmarker(
				options[SyncStorageKeys.AUTO_PRUNE_BOOKMARK_NAME],
				options[SyncStorageKeys.AUTO_PRUNE_BOOKMARK] && pruneConfig.featureSupported(Features.Bookmarks),
			);
			const pruner = new TabPruner(bookmarker);
			await runSweep({ options, config: pruneConfig, grouper, pruner });
		} catch (error) {
			console.error('unable to run the initial age check', error);
		}
	}
};

/** Register every lifecycle listener. Called synchronously from the worker. */
export function registerLifecycleListeners() {
	const created = createCreatedListener();
	const replaced = createReplacedListener();
	const focused = createWindowFocusListener();
	const startup = createStartupListener();

	chrome.tabs.onCreated.addListener(created);
	chrome.tabs.onReplaced.addListener(replaced);

	if (chrome.windows?.onFocusChanged?.addListener) {
		chrome.windows.onFocusChanged.addListener(focused);
	}

	if (chrome.runtime?.onStartup?.addListener) {
		chrome.runtime.onStartup.addListener(startup);
	}
}
