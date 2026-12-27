import { Injectable, signal } from '@angular/core';
import { keyProvider, Provider, providers } from './ai-models';

/** What the page may show about the connection. The key itself is only handed out by key(). */
export interface Connection {
    provider: Provider;
    model: string;
    /** Last four characters, to tell keys apart. */
    ending: string;
    remembered: boolean;
    /** Also rank with the in-browser meaning model, which is a large download. */
    meaning: boolean;
}

interface Saved {
    key: string;
    model: string;
    meaning: boolean;
}

const databaseName = 'quran-ai-key';
const storeName = 'connection';

/**
 * Holds the visitor's API key.
 *
 * By default the key lives in this object only and is gone when the page closes or reloads. When the visitor asks to
 * remember it, it is stored in IndexedDB encrypted with a key that the browser will not export. That keeps the text of
 * the API key out of the browser's files and backups; it cannot protect against code that runs on this same site.
 */
@Injectable({ providedIn: 'root' })
export class AiKeyService {
    #key = '';
    #restoring?: Promise<void>;
    // Connecting or forgetting while a saved key is being read must win over the saved key.
    #changes = 0;
    readonly connection = signal<Connection | null>(null);
    readonly canRemember = typeof indexedDB !== 'undefined' && !!globalThis.crypto?.subtle;

    key(): string {
        return this.#key;
    }

    restore(): Promise<void> {
        return (this.#restoring ??= this.#read());
    }

    /** Returns false when the visitor asked to remember the key and the browser could not store it. */
    async connect(key: string, model: string, options: { remember: boolean; meaning: boolean }): Promise<boolean> {
        const change = ++this.#changes;
        this.#set({ key, model, meaning: options.meaning }, false);
        if (!options.remember) {
            await this.#erase();
            return true;
        }
        try {
            await this.#write({ key, model, meaning: options.meaning });
            if (change === this.#changes) this.connection.update((current) => current && { ...current, remembered: true });
            else await this.#erase();
            return true;
        } catch {
            return false;
        }
    }

    async forget(): Promise<void> {
        this.#changes++;
        this.#key = '';
        this.connection.set(null);
        await this.#erase();
    }

    #set(saved: Saved, remembered: boolean): boolean {
        const provider = keyProvider(saved.key);
        if (!provider) return false;
        this.#key = saved.key;
        const known = providers[provider].models;
        this.connection.set({
            provider,
            model: known.some((model) => model.id === saved.model) ? saved.model : known[0].id,
            ending: saved.key.slice(-4),
            remembered,
            meaning: saved.meaning === true,
        });
        return true;
    }

    async #read(): Promise<void> {
        if (!this.canRemember) return;
        const change = this.#changes;
        try {
            const record = await this.#store<{ secret: CryptoKey; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined>('readonly', (store) => store.get('current'));
            if (!record) return;
            const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, record.secret, record.data);
            if (change === this.#changes) this.#set(JSON.parse(new TextDecoder().decode(text)), true);
        } catch {
            // An unreadable record is useless; the visitor can enter the key again.
            if (change === this.#changes) await this.#erase();
        }
    }

    async #write(saved: Saved): Promise<void> {
        const secret = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, new TextEncoder().encode(JSON.stringify(saved)));
        await this.#store('readwrite', (store) => store.put({ secret, iv, data }, 'current'));
    }

    async #erase(): Promise<void> {
        if (!this.canRemember) return;
        try {
            await this.#store('readwrite', (store) => store.clear());
        } catch {
            // Without storage there is nothing saved to erase.
        }
    }

    #store<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest): Promise<T> {
        return new Promise((resolve, reject) => {
            const opening = indexedDB.open(databaseName, 1);
            opening.onupgradeneeded = () => opening.result.createObjectStore(storeName);
            opening.onerror = () => reject(opening.error);
            opening.onsuccess = () => {
                const database = opening.result;
                const transaction = database.transaction(storeName, mode);
                const request = act(transaction.objectStore(storeName));
                transaction.oncomplete = () => { database.close(); resolve(request.result as T); };
                transaction.onabort = transaction.onerror = () => { database.close(); reject(transaction.error); };
            };
        });
    }
}
