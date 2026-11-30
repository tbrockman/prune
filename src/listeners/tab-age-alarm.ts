import TabGrouper from '~tab/grouper';
import TabPruner from '~tab/pruner';
import TabBookmarker from '~tab/bookmarker';
import { runSweep } from '~tab/sweep';
import { config, Features, type PruneConfig } from '~util/config';
import { SyncStorageKeys } from '~enums';
import { getSyncStorage } from '~util/storage';
import { TAB_AGE_ALARM_NAME } from '~constants';

/**
 * The periodic age check.
 *
 * All of the decisions live in ~tab/sweep so they can be tested as one pure
 * function; this module is only wiring.
 */
export const createListener = (pruneConfig: PruneConfig = config) => {
	return async (alarm: chrome.alarms.Alarm) => {
		if (!alarm || alarm.name !== TAB_AGE_ALARM_NAME) return;

		try {
			const options = await getSyncStorage();

			const grouper = new TabGrouper(pruneConfig.featureSupported(Features.TabGroups));
			const bookmarker = new TabBookmarker(
				options[SyncStorageKeys.AUTO_PRUNE_BOOKMARK_NAME],
				options[SyncStorageKeys.AUTO_PRUNE_BOOKMARK] && pruneConfig.featureSupported(Features.Bookmarks),
			);
			const pruner = new TabPruner(bookmarker);

			await runSweep({
				options,
				config: pruneConfig,
				grouper,
				pruner,
			});
		} catch (error) {
			console.error('unable to run the tab age check', error);
		}
	};
};
