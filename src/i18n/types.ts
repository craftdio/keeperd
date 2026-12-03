import type { en } from './locales/en';

export type LanguageTranslation = {
    // New controls fall back to English until each locale is translated.
    translation: Omit<
        typeof en.translation,
        'color_picker' | 'selected_table_colors' | 'ai_domain_layout'
    > &
        Partial<
            Pick<
                typeof en.translation,
                'color_picker' | 'selected_table_colors' | 'ai_domain_layout'
            >
        >;
};

export type LanguageMetadata = {
    name: string;
    nativeName: string;
    code: string;
};
