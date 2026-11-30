import React, { useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import UndoIcon from '@mui/icons-material/Undo';
import { SyncStorageKeys } from '~enums';
import { useSyncStorage } from '~hooks/useStorage';
import { useUnclosed } from '~hooks/useUnclosed';
import type { UnclosedEntry } from '~tab/unclosed';

import './RecentlyPruned.css';

const VISIBLE_ENTRIES = 5;

function getPageName(entry: UnclosedEntry) {
	if (entry.title) return entry.title;

	try {
		return new URL(entry.url).hostname || entry.url;
	} catch (error) {
		return entry.url;
	}
}

function getRelativeTime(at: number, now = Date.now()) {
	const minutes = Math.floor(Math.max(0, now - at) / 60000);

	if (minutes < 1) return chrome.i18n.getMessage('recentlyPrunedJustNow');
	if (minutes < 60) return chrome.i18n.getMessage('recentlyPrunedMinutesAgo', [String(minutes)]);

	const hours = Math.floor(minutes / 60);
	if (hours < 24) return chrome.i18n.getMessage('recentlyPrunedHoursAgo', [String(hours)]);

	return chrome.i18n.getMessage('recentlyPrunedDaysAgo', [String(Math.floor(hours / 24))]);
}

function getActionText(entry: UnclosedEntry, groupName: string) {
	return entry.action === 'grouped'
		? chrome.i18n.getMessage('recentlyPrunedGrouped', [groupName])
		: chrome.i18n.getMessage('recentlyPrunedClosed');
}

function getRestoreLabel(entry: UnclosedEntry, pageName: string) {
	return entry.action === 'grouped'
		? chrome.i18n.getMessage('recentlyPrunedUngroupLabel', [pageName])
		: chrome.i18n.getMessage('recentlyPrunedReopenLabel', [pageName]);
}

// The tabs prune closed or moved on its own, with a way back for each of them.
export function RecentlyPruned() {
	const { entries, loading, restore, clear } = useUnclosed();
	const storage = useSyncStorage([SyncStorageKeys.AUTO_GROUP_NAME]);
	const [pending, setPending] = useState<string | null>(null);

	// Nothing to undo is the common case: take up no space at all.
	if (entries.length === 0) return null;

	const title = chrome.i18n.getMessage('recentlyPrunedTitle');
	const undoLastText = chrome.i18n.getMessage('recentlyPrunedUndoLast');
	const clearText = chrome.i18n.getMessage('recentlyPrunedClear');
	const reopenText = chrome.i18n.getMessage('recentlyPrunedReopen');
	const ungroupText = chrome.i18n.getMessage('recentlyPrunedUngroup');
	const groupName = storage[SyncStorageKeys.AUTO_GROUP_NAME] || chrome.i18n.getMessage('groupNameDefault');

	const newest = entries[0];
	const visible = entries.slice(0, VISIBLE_ENTRIES);
	const busy = pending !== null;

	const restoreEntry = async (id: string) => {
		// One restore at a time: a second click would race the log rewrite.
		if (busy) return;

		setPending(id);
		try {
			await restore(id);
		} finally {
			setPending(null);
		}
	};

	return (
		<Box className="recently-pruned" aria-busy={loading}>
			<Box className="recently-pruned-header">
				<Typography component="h2" className="recently-pruned-title">
					{title}
				</Typography>
				<Button
					size="small"
					variant="contained"
					color="secondary"
					className="recently-pruned-undo"
					startIcon={<UndoIcon />}
					disabled={busy}
					aria-label={chrome.i18n.getMessage('recentlyPrunedUndoLastLabel', [getPageName(newest)])}
					onClick={() => restoreEntry(newest.id)}
				>
					{undoLastText}
				</Button>
				<Button
					size="small"
					variant="text"
					className="recently-pruned-clear"
					disabled={busy}
					onClick={() => clear()}
				>
					{clearText}
				</Button>
			</Box>
			<ul className="recently-pruned-list">
				{visible.map((entry) => {
					const pageName = getPageName(entry);
					const isGrouped = entry.action === 'grouped';

					return (
						<li className="recently-pruned-row" key={entry.id}>
							<Box className="recently-pruned-details">
								<span className="recently-pruned-page" title={entry.title || entry.url}>
									{pageName}
								</span>
								<Box component="span" className="recently-pruned-meta">
									<span className="recently-pruned-age">{getRelativeTime(entry.at)}</span>
									<span className="recently-pruned-action">{getActionText(entry, groupName)}</span>
								</Box>
							</Box>
							<Button
								size="small"
								variant="text"
								className="recently-pruned-restore"
								disabled={busy}
								aria-label={getRestoreLabel(entry, pageName)}
								onClick={() => restoreEntry(entry.id)}
							>
								{isGrouped ? ungroupText : reopenText}
							</Button>
						</li>
					);
				})}
			</ul>
		</Box>
	);
}
