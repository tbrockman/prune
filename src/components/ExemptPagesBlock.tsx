import { FormControlLabel } from '@mui/material';
import { FormOption } from './FormOption';
import PersistedInput from './PersistedInput';
import { SyncStorageKeys } from '~enums';
import LabelWithHint from './LabelWithHint';
import { useSyncStorage } from '~hooks/useStorage';
import { setSyncStorage } from '~util/storage';
import { SiteListInput } from './SiteListInput';

export function ExemptPagesBlock() {
	const storage = useSyncStorage([
		SyncStorageKeys.SKIP_EXEMPT_PAGES,
		SyncStorageKeys.EXEMPT_PAGES
	])

	const exemptPagesInputPlaceholder = chrome.i18n.getMessage('exemptPagesInputPlaceholder');
	const exemptPagesLabel = chrome.i18n.getMessage('exemptPagesLabel');
	const exemptPagesHint = chrome.i18n.getMessage('exemptPagesHint');

	return (
		<FormOption>
			<FormControlLabel
				control={
					<PersistedInput
						component="checkbox"
						storageKey={SyncStorageKeys.SKIP_EXEMPT_PAGES}
					/>
				}
				label={
					<LabelWithHint
						hint={exemptPagesHint}
						label={exemptPagesLabel}
					/>
				}
			/>
			<SiteListInput
				value={storage[SyncStorageKeys.EXEMPT_PAGES] as string[]}
				onChange={(next) => setSyncStorage({ [SyncStorageKeys.EXEMPT_PAGES]: next })}
				disabled={!storage[SyncStorageKeys.SKIP_EXEMPT_PAGES]}
				placeholder={exemptPagesInputPlaceholder}
			/>
		</FormOption>
	)
}
