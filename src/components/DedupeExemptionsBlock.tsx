import { Typography } from '@mui/material';
import { FormOption } from './FormOption';
import { SyncStorageKeys } from '~enums';
import LabelWithHint from './LabelWithHint';
import { useSyncStorage } from '~hooks/useStorage';
import { setSyncStorage } from '~util/storage';
import { SiteListInput } from './SiteListInput';

import './DedupeExemptionsBlock.css';

/**
 * A list with no parent switch: an empty list means no exemptions, so there is
 * nothing to turn on. The label carries the body typography and the same indent
 * as the labels of the options above it, so the block reads as a peer.
 */
export function DedupeExemptionsBlock() {
	const storage = useSyncStorage([SyncStorageKeys.DEDUPE_EXEMPT_PAGES]);
	const label = chrome.i18n.getMessage('dedupeExemptPagesLabel');
	const hint = chrome.i18n.getMessage('dedupeExemptPagesHint');

	return (
		<FormOption className="dedupe-exemptions">
			<Typography component="div" className="dedupe-exemptions-label">
				<LabelWithHint label={label} hint={hint} />
			</Typography>
			<SiteListInput
				value={storage[SyncStorageKeys.DEDUPE_EXEMPT_PAGES] as string[]}
				onChange={(next) => setSyncStorage({ [SyncStorageKeys.DEDUPE_EXEMPT_PAGES]: next })}
				placeholder={chrome.i18n.getMessage('dedupeExemptPagesInputPlaceholder')}
			/>
		</FormOption>
	);
}
