export type Provider = 'claude' | 'openai';

export interface AiModel {
    id: string;
    label: string;
}

export const providers: Record<Provider, { name: string; models: AiModel[]; keysPage: string }> = {
    claude: {
        name: 'Claude',
        keysPage: 'https://platform.claude.com/settings/keys',
        models: [
            { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (الأدق)' },
            { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (متوازن)' },
            { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (الأقل تكلفة)' },
        ],
    },
    openai: {
        name: 'ChatGPT',
        keysPage: 'https://platform.openai.com/api-keys',
        models: [
            { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (متوازن)' },
            { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra (الأدق)' },
            { id: 'gpt-6-luna', label: 'GPT-6 Luna (الأقل تكلفة)' },
        ],
    },
};

/**
 * Which service a key belongs to, from its own prefix. The visitor never picks the service, so a key cannot be sent to
 * the wrong one. Admin keys and sign-in tokens can do far more than answer questions, so they are refused.
 */
export function keyProvider(key: string): Provider | null {
    if (/^sk-ant-(?!admin|oat|ort|sid)[\w-]{20,400}$/.test(key)) return 'claude';
    if (/^sk-(?!ant-|admin)[\w-]{20,400}$/.test(key)) return 'openai';
    return null;
}
