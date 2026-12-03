import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let module;
beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = '';
});
afterEach(() => {
    module?.installBrowserDiagnostics()();
    document.body.innerHTML = '';
    document.head.querySelectorAll('style').forEach((style) => style.remove());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});
const response = (value) => ({ ok: true, json: async () => value });

it('browser error and rejection reports exclude original messages, stacks, URLs and arbitrary names', async () => {
    const fetch = vi.fn(async () => response({ accepted: true }));
    vi.stubGlobal('fetch', fetch);
    module = await import('./diagnostics-browser.js');
    const privateValue =
        'PRIVATE_SQL_/Users/person/token_https://github.com/private/repo';
    window.dispatchEvent(
        new ErrorEvent('error', {
            filename: new URL('/assets/app.js?token=PRIVATE', location.href)
                .href,
            message: privateValue,
            error: new TypeError(privateValue),
        })
    );
    const rejection = new Event('unhandledrejection');
    Object.defineProperty(rejection, 'reason', {
        value: {
            name: privateValue,
            message: privateValue,
            stack: privateValue,
        },
    });
    window.dispatchEvent(rejection);
    expect(fetch).toHaveBeenCalledTimes(2);
    const bodies = fetch.mock.calls.map(([, options]) =>
        JSON.parse(options.body)
    );
    expect(bodies).toEqual([
        { action: 'browser', code: 'BROWSER_ERROR', errorType: 'TypeError' },
        { action: 'browser', code: 'BROWSER_REJECTION', errorType: 'Error' },
    ]);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain(privateValue);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain('token=PRIVATE');
});

it('extension errors are ignored, bursts are bounded, and failed reporting creates no rejection', async () => {
    const fetch = vi.fn(async () => {
        throw new Error('offline');
    });
    vi.stubGlobal('fetch', fetch);
    module = await import('./diagnostics-browser.js');
    window.dispatchEvent(
        new ErrorEvent('error', {
            filename: 'chrome-extension://extension/script.js',
            error: new Error('private'),
        })
    );
    expect(fetch).not.toHaveBeenCalled();
    for (let i = 0; i < 30; i++)
        window.dispatchEvent(
            new ErrorEvent('error', { error: new Error('private') })
        );
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(10);
});

it('missing destinations stay local and the panel has no consent or disable controls', async () => {
    vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
            response({
                available: true,
                configured: false,
                enabled: false,
                destination: null,
                records: [],
            })
        )
    );
    module = await import('./diagnostics-browser.js');
    const panel = module.mountDiagnosticsUI(document.body);
    document.querySelector('#erd-diagnostics').click();
    await vi.waitFor(() =>
        expect(panel.querySelector('[data-destination]').textContent).toContain(
            '설정되지 않았습니다'
        )
    );
    expect(panel.hidden).toBe(false);
    expect(panel.querySelector('[data-consent]')).toBeNull();
    expect(panel.querySelector('input')).toBeNull();
    expect(panel.querySelector('[data-test]').disabled).toBe(true);
    panel.querySelector('[data-close]').click();
    expect(panel.hidden).toBe(true);
    expect(document.activeElement.id).toBe('erd-diagnostics');
    fetch.mockResolvedValue(
        response({
            available: false,
            configured: false,
            enabled: false,
            records: [],
        })
    );
    document.querySelector('#erd-diagnostics').click();
    await vi.waitFor(() =>
        expect(panel.querySelector('[data-destination]').textContent).toContain(
            '사용할 수 없습니다'
        )
    );
    expect(panel.querySelector('[data-export]').disabled).toBe(true);
    expect(panel.querySelector('[data-clear]').disabled).toBe(true);
});

it('automatic reporting preview, test and clear use only the diagnostic API', async () => {
    const enabled = true;
    let records = [
        {
            event: { message: 'KeepERD SCHEMA_REPLAY_FAILED' },
            delivery: 'local',
        },
    ];
    const fetch = vi.fn(async (_url, options = {}) => {
        const input = options.body ? JSON.parse(options.body) : null;
        if (input?.action === 'clear') records = [];
        if (input?.action === 'test') return response({ delivery: 'sent' });
        return response({
            available: true,
            configured: true,
            enabled,
            destination: 'ingest.example.invalid',
            records,
        });
    });
    vi.stubGlobal('fetch', fetch);
    module = await import('./diagnostics-browser.js');
    const panel = module.mountDiagnosticsUI(document.body);
    document.querySelector('#erd-diagnostics').click();
    expect(panel.querySelector('[data-consent]')).toBeNull();
    await vi.waitFor(() =>
        expect(panel.querySelector('[data-test]').disabled).toBe(false)
    );
    expect(panel.querySelector('[data-preview]').textContent).toContain(
        'SCHEMA_REPLAY_FAILED'
    );
    panel.querySelector('[data-test]').click();
    await vi.waitFor(() =>
        expect(panel.querySelector('[data-status]').textContent).toContain(
            '테스트 오류를 보냈습니다'
        )
    );
    panel.querySelector('[data-clear]').click();
    await vi.waitFor(() =>
        expect(panel.querySelector('[data-preview]').textContent).toBe('[]')
    );
    expect(
        fetch.mock.calls.some(([, options]) =>
            options?.body?.includes('configure')
        )
    ).toBe(false);
    expect(fetch.mock.calls.every(([url]) => url === '/api/diagnostics')).toBe(
        true
    );
});
