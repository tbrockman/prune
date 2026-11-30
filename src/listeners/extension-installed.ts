import { recordTabVisits } from '~tab/ledger';
import { runInstallSweep } from './lifecycle';

/** The key the old url-keyed tracker wrote to. It has no meaning any more. */
const LEGACY_TRACKER_KEY = 'tabs';

/**
 * Install / update.
 *
 * The old version cleared chrome.storage.local wholesale on a major upgrade,
 * which also wipes settings and (now) the undo log. Only the obsolete tracker
 * key is removed.
 */
export const createListener = () => {
	return async (details: chrome.runtime.InstalledDetails) => {
		try {
			if (details?.reason === 'update' || details?.reason === 'install') {
				for (const area of ['local', 'sync'] as chrome.storage.AreaName[]) {
					try {
						await chrome.storage[area].remove(LEGACY_TRACKER_KEY);
					} catch (error) {
						console.debug('unable to clear the legacy tracker from', area, error);
					}
				}
			}

			// Every tab that is open right now is simply "seen now", so a session
			// restore is never mistaken for a pile of abandoned tabs.
			try {
				const tabs = await chrome.tabs.query({});
				await recordTabVisits(tabs);
			} catch (error) {
				console.debug('unable to seed the tab ledger', error);
			}

			await runInstallSweep();
		} catch (error) {
			console.error('unable to handle an install event', error);
		}
	};
};
