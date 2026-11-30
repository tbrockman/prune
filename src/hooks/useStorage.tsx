import { useEffect, useState } from "react";
import type { Values } from "~types";
import { getStorage, type SyncStorage } from "~util/storage";
import { defaultSyncStorage } from "~util/storage";

// A perhaps incorrect and overly confusing way of ensuring we only 
// try to retrieve keys that are actually in storage (and we've specified defaults for)

// Settings are persisted as JSON text, but the storage area can also hand back a
// raw value (a key written before it was stringified, or by another surface), so
// only strings are parsed here and everything else is narrowed to a Values.
function parseStoredValue(value: unknown): Values | undefined {
    if (typeof value === 'string') {
        try {
            return JSON.parse(value);
        } catch (error) {
            console.debug('unable to parse a stored value', error);
            return value;
        }
    }

    // Numbers, booleans, null and objects were never JSON text, so hand them back
    // untouched; anything else (a function, a symbol) is not a setting at all.
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'object') return value;

    return undefined;
}

export function useSyncStorage<T extends (keyof SyncStorage)[]>(keys: T): {
    [K in T[number]]: SyncStorage[K];
} {
    const obj = keys.reduce((acc, key) => {
        return { ...acc, [key]: defaultSyncStorage[key] }
    }, {} as {
        [K in T[number]]: SyncStorage[K];
    });

    return useStorage(obj, 'sync');
}

export function useStorage<T extends Record<string, Values>>(keysWithDefaults: T, storageArea: chrome.storage.AreaName = 'sync'): T {
    const [state, setState] = useState(keysWithDefaults);

    const listener = (event: Record<string, chrome.storage.StorageChange>, area: chrome.storage.AreaName) => {

        if (area !== storageArea) return;

        const intersection = Object.entries(event).filter(([key,]) => keysWithDefaults.hasOwnProperty(key));

        if (intersection.length == 0) return;

        const newStorage: T = intersection.reduce((acc, [key, { newValue }]) => {
            if (!keysWithDefaults.hasOwnProperty(key)) return acc;

            return { ...acc, [key]: parseStoredValue(newValue) }
        }, state);

        setState(newStorage);
    }

    useEffect(() => {
        if (!keysWithDefaults || Object.keys(keysWithDefaults).length == 0) return;

        getStorage(storageArea, keysWithDefaults).then((response) => {
            setState(response);
        });
    }, [])

    useEffect(() => {
        chrome.storage.onChanged.addListener(listener);

        return () => {
            chrome.storage.onChanged.removeListener(listener);
        }
    }, [keysWithDefaults])
    return state;
}