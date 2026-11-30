import { useCallback, useEffect, useRef, useState } from "react";
import {
    clearUnclosed,
    listUnclosed,
    restoreUnclosed,
    UNCLOSED_STORAGE_KEY,
    type UnclosedEntry,
} from "~tab/unclosed";

export type UnclosedHook = {
    entries: UnclosedEntry[];
    loading: boolean;
    refresh: () => Promise<void>;
    restore: (id: string) => Promise<boolean>;
    clear: () => Promise<void>;
};

// Reads the log of tabs prune closed or moved on its own, and keeps it current
// while the popup is open so that an undo is always one click away.
export function useUnclosed(): UnclosedHook {
    const [entries, setEntries] = useState<UnclosedEntry[]>([]);
    const [loading, setLoading] = useState(true);
    // The popup can disappear mid-read; never set state after that happens.
    const alive = useRef(true);

    const refresh = useCallback(async () => {
        try {
            const next = await listUnclosed();
            if (alive.current) setEntries(next);
        } catch (error) {
            console.error("unable to read the recently pruned tabs", error);
        }
    }, []);

    useEffect(() => {
        alive.current = true;

        refresh().finally(() => {
            if (alive.current) setLoading(false);
        });

        // The background worker records every close and group move here.
        const onStorageChanged = (
            changes: Record<string, chrome.storage.StorageChange>,
            area: chrome.storage.AreaName,
        ) => {
            if (area !== "local" || !(UNCLOSED_STORAGE_KEY in changes)) return;
            refresh();
        };

        // An open popup is reused, so re-read whenever it becomes visible again.
        const onVisibilityChanged = () => {
            if (document.visibilityState === "visible") refresh();
        };

        chrome.storage.onChanged.addListener(onStorageChanged);
        document.addEventListener("visibilitychange", onVisibilityChanged);

        return () => {
            alive.current = false;
            chrome.storage.onChanged.removeListener(onStorageChanged);
            document.removeEventListener("visibilitychange", onVisibilityChanged);
        };
    }, [refresh]);

    const restore = useCallback(async (id: string) => {
        try {
            return await restoreUnclosed(id);
        } catch (error) {
            console.error("unable to restore a tab", error);
            return false;
        } finally {
            await refresh();
        }
    }, [refresh]);

    const clear = useCallback(async () => {
        try {
            await clearUnclosed();
        } catch (error) {
            console.error("unable to clear the recently pruned tabs", error);
        }
        await refresh();
    }, [refresh]);

    return { entries, loading, refresh, restore, clear };
}
