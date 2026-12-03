// Called only after the server's existing Host/Origin/fetch-site checks.
export async function diagnosticsRequest(req, res, reporter) {
    const json = (status, value) =>
        res
            .writeHead(status, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            })
            .end(JSON.stringify(value));
    if (req.method === 'GET') {
        json(200, { ...reporter.status(), records: reporter.recent() });
        return;
    }
    if (req.method !== 'POST' || req.headers['x-local-erd'] !== 'sync') {
        json(403, { error: '같은 KeepERD 화면에서 요청하세요.' });
        return;
    }
    try {
        let body = '';
        let bytes = 0;
        for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes <= 2048) body += chunk;
        }
        if (bytes > 2048) throw new Error('Diagnostic request too large');
        const input = JSON.parse(body);
        if (!input || typeof input !== 'object' || Array.isArray(input))
            throw new Error('Invalid input');
        const keys = Object.keys(input);
        if (input.action === 'clear' && keys.length === 1) {
            if (!reporter.clear())
                throw new Error('Diagnostic storage unavailable');
            json(200, reporter.status());
        } else if (
            input.action === 'browser' &&
            keys.length === 3 &&
            keys.includes('code') &&
            keys.includes('errorType') &&
            ['BROWSER_ERROR', 'BROWSER_REJECTION'].includes(input.code)
        ) {
            // The browser cannot supply arbitrary context, identity, or messages.
            void reporter.capture({
                component: 'browser',
                operation: 'render',
                stage: 'render',
                code: input.code,
                errorType: input.errorType,
            });
            json(202, { accepted: true });
        } else if (
            input.action === 'test' &&
            keys.length === 1 &&
            reporter.status().enabled
        ) {
            const result = await reporter.capture({
                component: 'diagnostics',
                operation: 'diagnostics',
                stage: 'report',
                code: 'DIAGNOSTICS_TEST',
            });
            json(200, result);
        } else throw new Error('Invalid input');
    } catch {
        json(400, {
            error: '오류 보고 요청을 확인하세요. 전송 대상 또는 저장 상태를 확인하세요.',
        });
    }
}
