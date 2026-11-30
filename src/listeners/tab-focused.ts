import { SyncStorageKeys } from '~enums';
import { recordTabVisit } from '~tab/ledger';
import { getSuspendPageRedirectUrl, tabExemptionsApply } from '~tab/util';
import { getSyncStorage } from '~util/storage';

/**
 * A tab came into focus. Record it first — that is the whole point of this
 * listener now — and only then consider productivity mode.
 */
export const createListener = () => {
	return async (activeInfo: { tabId: number; windowId?: number }) => {
		try {
			const tab = await chrome.tabs.get(activeInfo.tabId);
			if (!tab) return;

			await recordTabVisit(tab);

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
				}
			}
		} catch (error) {
			console.error('unable to handle a tab focus', error);
		}
	};
};
