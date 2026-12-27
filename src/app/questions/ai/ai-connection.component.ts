import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AiError, checkKey } from './ai-client';
import { aiErrors } from './ai-errors';
import { AiKeyService } from './ai-key.service';
import { keyProvider, providers } from './ai-models';

@Component({
    selector: 'ai-connection',
    imports: [FormsModule],
    templateUrl: './ai-connection.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiConnectionComponent {
    private readonly keys = inject(AiKeyService);
    private checking?: AbortController;

    /** Download size of the in-browser meaning model; 0 when it is unavailable. */
    readonly megabytes = input(0);

    readonly providers = providers;
    readonly canRemember = this.keys.canRemember;
    readonly connection = this.keys.connection;
    readonly open = signal(false);
    readonly key = signal('');
    readonly model = signal('');
    readonly remember = signal(false);
    readonly meaning = signal(false);
    readonly busy = signal(false);
    readonly message = signal('');

    readonly provider = computed(() => keyProvider(this.key().trim()));
    readonly models = computed(() => { const provider = this.provider(); return provider ? providers[provider].models : []; });
    readonly chosenModel = computed(() => (this.models().some((model) => model.id === this.model()) ? this.model() : this.models()[0]?.id ?? ''));

    constructor() {
        inject(DestroyRef).onDestroy(() => this.checking?.abort());
        void this.keys.restore();
    }

    async connect(): Promise<void> {
        const key = this.key().trim();
        const provider = this.provider();
        if (this.busy()) return;
        if (!provider) {
            this.message.set('هذا ليس مفتاح API من Claude أو OpenAI. يبدأ المفتاح بـ sk-، ولا تُقبل مفاتيح الإدارة.');
            return;
        }
        const model = this.chosenModel();
        const checking = (this.checking = new AbortController());
        this.busy.set(true);
        this.message.set('');
        try {
            await checkKey(provider, key, model, checking.signal);
            if (checking.signal.aborted) return;
            const stored = await this.keys.connect(key, model, { remember: this.remember(), meaning: this.meaning() });
            this.key.set('');
            this.open.set(false);
            if (!stored) this.message.set('المفتاح يعمل، لكن المتصفح لم يستطع حفظه. سيبقى حتى تغلق الصفحة.');
        } catch (error) {
            if (!checking.signal.aborted) this.message.set(aiErrors[error instanceof AiError ? error.code : 'other']);
        } finally {
            this.busy.set(false);
        }
    }

    cancel(): void {
        this.checking?.abort();
        this.key.set('');
        this.message.set('');
        this.open.set(false);
    }

    async forget(): Promise<void> {
        this.message.set('');
        await this.keys.forget();
    }
}
