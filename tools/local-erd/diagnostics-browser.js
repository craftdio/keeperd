const names = new Set([
    'Error',
    'TypeError',
    'RangeError',
    'ReferenceError',
    'SyntaxError',
    'AbortError',
    'ChunkLoadError',
]);
const request = async (input) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
        const response = await fetch('/api/diagnostics', {
            method: input ? 'POST' : 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal,
            ...(input
                ? {
                      headers: {
                          'Content-Type': 'application/json',
                          'X-Local-ERD': 'sync',
                      },
                      body: JSON.stringify(input),
                  }
                : {}),
        });
        if (!response.ok)
            throw new Error('오류 보고 설정을 확인하지 못했습니다.');
        return await response.json();
    } finally {
        clearTimeout(timer);
    }
};

let dispose;
export function installBrowserDiagnostics() {
    if (dispose) return dispose;
    let windowStart = Date.now();
    let count = 0;
    const send = (code, error) => {
        try {
            if (Date.now() - windowStart > 60000) {
                windowStart = Date.now();
                count = 0;
            }
            if (count++ >= 10) return;
            const errorType = names.has(error?.name) ? error.name : 'Error';
            // No Error object, stack, message, URL, DOM or user action is sent.
            void request({ action: 'browser', code, errorType }).catch(
                () => {}
            );
        } catch {
            /* Error reporting must not generate another browser error. */
        }
    };
    const onError = (event) => {
        if (event.filename) {
            try {
                if (
                    new URL(event.filename, location.href).origin !==
                    location.origin
                )
                    return;
            } catch {
                return;
            }
        }
        send('BROWSER_ERROR', event.error);
    };
    const onRejection = (event) => send('BROWSER_REJECTION', event.reason);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    dispose = () => {
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onRejection);
        dispose = undefined;
    };
    return dispose;
}
installBrowserDiagnostics();

export function mountDiagnosticsUI(parent) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '진단 정보';
    button.id = 'erd-diagnostics';
    button.setAttribute('aria-haspopup', 'dialog');
    parent.append(button);
    const panel = document.createElement('div');
    panel.id = 'erd-diagnostics-panel';
    panel.hidden = true;
    panel.innerHTML = `<section role="dialog" aria-modal="true" aria-labelledby="erd-diagnostics-title" tabindex="-1">
      <h2 id="erd-diagnostics-title">진단 정보</h2>
      <p>오류 발생 시 앱 버전·OS·CPU·DB 종류와 실패 단계·고정 오류 코드와 서버 오류의 안전한 메시지·앱 코드 위치·원인 예외를 Sentry로 자동 전송합니다.</p>
      <p>SQL·스키마·테이블명, 저장소·브랜치·사용자 파일 경로, 인증정보와 검증하지 않은 원문 오류는 포함하지 않습니다. Sentry는 연결 과정에서 IP 주소를 처리하며, 이벤트에는 추정 국가·도시·지역을 남기고 IP·계정·이메일 등 개인 식별 정보와 좌표·우편번호는 제거하도록 설정했습니다.</p>
      <p>로컬에는 최근 진단 기록 100개를 보관합니다. 이전 기록은 자동 업로드하지 않습니다.</p>
      <p data-destination></p>
      <p data-status role="status" aria-live="polite"></p>
      <div class="diagnostics-actions"><button type="button" data-export disabled>기록 내보내기</button><button type="button" data-clear disabled>로컬 기록 삭제</button><button type="button" data-test disabled>테스트 오류 보내기</button><button type="button" data-close>닫기</button></div>
      <details><summary>최근 전송 항목 미리보기</summary><pre data-preview></pre></details>
    </section>`;
    const style = document.createElement('style');
    style.textContent = `#erd-diagnostics-panel[hidden]{display:none}#erd-diagnostics-panel{position:fixed;inset:0;z-index:100005;background:#0009;display:grid;place-items:center;padding:20px;color:#e2e8f0;font:13px/1.6 system-ui}#erd-diagnostics-panel section{background:#171a23;border:1px solid #364152;border-radius:14px;padding:24px;width:min(560px,100%);max-height:85vh;overflow:auto;box-sizing:border-box}#erd-diagnostics-panel h2{margin:0 0 12px;font-size:20px}#erd-diagnostics-panel button{color:inherit;background:#263244;border:1px solid #475569;border-radius:7px;padding:8px 10px;cursor:pointer;font:inherit}#erd-diagnostics-panel button:disabled{opacity:.5;cursor:default}#erd-diagnostics-panel .diagnostics-actions{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}#erd-diagnostics-panel pre{max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:11px}#erd-diagnostics-panel :focus-visible{outline:2px solid #a5b4fc;outline-offset:3px}`;
    document.head.append(style);
    document.body.append(panel);
    const message = panel.querySelector('[data-status]');
    const destination = panel.querySelector('[data-destination]');
    const preview = panel.querySelector('[data-preview]');
    const test = panel.querySelector('[data-test]');
    let current;
    let records = [];
    let busy = false;
    const reflect = (status) => {
        current = status;
        test.disabled = !status.enabled || busy;
        destination.textContent = !status.available
            ? '로컬 진단 기록을 사용할 수 없습니다. 파일 권한과 저장 공간을 확인하세요.'
            : status.destination
              ? `전송 대상: ${status.destination}`
              : '전송 대상이 아직 설정되지 않았습니다. 현재 외부로 전송하지 않습니다.';
        panel.querySelector('[data-export]').disabled =
            !status.available || busy;
        panel.querySelector('[data-clear]').disabled =
            !status.available || busy;
    };
    const load = async () => {
        const value = await request();
        records = value.records ?? [];
        reflect(value);
        preview.textContent = JSON.stringify(records.slice(0, 10), null, 2);
    };
    const action = async (input) => {
        if (busy) return;
        busy = true;
        if (current) reflect(current);
        message.textContent = '처리 중…';
        try {
            const result = await request(input);
            await load();
            message.textContent =
                input.action === 'test'
                    ? result.delivery === 'sent'
                        ? 'Sentry로 테스트 오류를 보냈습니다.'
                        : '전송되지 않았습니다. 대상·네트워크 또는 전송 제한을 확인하세요.'
                    : '처리했습니다.';
        } catch (error) {
            message.textContent = error.message;
        } finally {
            busy = false;
            if (current) reflect(current);
        }
    };
    const close = () => {
        panel.hidden = true;
        button.focus();
    };
    button.addEventListener('click', () => {
        panel.hidden = false;
        panel.querySelector('section').focus();
        message.textContent = '설정을 불러오는 중…';
        void load()
            .then(() => {
                message.textContent = '';
            })
            .catch((error) => {
                message.textContent = error.message;
            });
    });
    panel
        .querySelector('[data-clear]')
        .addEventListener('click', () => void action({ action: 'clear' }));
    test.addEventListener('click', () => void action({ action: 'test' }));
    panel.querySelector('[data-export]').addEventListener('click', () => {
        const url = URL.createObjectURL(
            new Blob(
                [
                    JSON.stringify(
                        { format: 'keeperd-diagnostics-v1', records },
                        null,
                        2
                    ),
                ],
                { type: 'application/json' }
            )
        );
        const link = document.createElement('a');
        link.href = url;
        link.download = 'keeperd-diagnostics.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
    });
    panel.querySelector('[data-close]').addEventListener('click', close);
    panel.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close();
        }
        if (event.key === 'Tab') {
            const focusable = [
                ...panel.querySelectorAll(
                    'button:not(:disabled),input:not(:disabled),summary'
                ),
            ];
            const first = focusable[0],
                last = focusable.at(-1);
            if (
                event.shiftKey &&
                (document.activeElement === first ||
                    document.activeElement === panel.querySelector('section'))
            ) {
                event.preventDefault();
                last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
            }
        }
    });
    return panel;
}
