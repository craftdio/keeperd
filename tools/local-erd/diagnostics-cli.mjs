import { createDiagnostics } from './diagnostics.mjs';

const help = `KeepERD error diagnostics

Usage: keeperd diagnostics [status|export|clear|test]

  status   Show automatic reporting, configured destination and local record count
  export   Print the bounded, sanitized local records as JSON
  clear    Delete local diagnostic records
  test     Send a synthetic test error (requires a destination)

New unexpected errors are reported automatically when a destination is configured. SQL, schema names, repository URLs, branches,
user paths, credentials and unreviewed raw errors are never included.
Server failures include catalogued messages, public app source locations and sanitized causes. Existing local records
are never uploaded automatically.`;

if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(help);
} else {
    const reporter = createDiagnostics();
    try {
        const args = process.argv.slice(2);
        const command = args[0] ?? 'status';
        if (args.length > 1) throw new Error(help);
        switch (command) {
            case 'status':
                console.log(JSON.stringify(reporter.status(), null, 2));
                break;
            case 'export':
                if (!reporter.status().available)
                    throw new Error('로컬 진단 기록을 읽을 수 없습니다.');
                console.log(
                    JSON.stringify(
                        {
                            format: 'keeperd-diagnostics-v1',
                            records: reporter.recent(),
                        },
                        null,
                        2
                    )
                );
                break;
            case 'clear':
                if (!reporter.clear())
                    throw new Error('로컬 진단 기록을 삭제하지 못했습니다.');
                console.log(JSON.stringify(reporter.status(), null, 2));
                break;
            case 'test': {
                if (!reporter.status().enabled)
                    throw new Error('설정된 전송 대상이 필요합니다.');
                const result = await reporter.capture({
                    component: 'diagnostics',
                    operation: 'diagnostics',
                    stage: 'report',
                    code: 'DIAGNOSTICS_TEST',
                });
                console.log(JSON.stringify(result, null, 2));
                if (result.delivery !== 'sent') process.exitCode = 1;
                break;
            }
            default:
                throw new Error(help);
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    } finally {
        reporter.close();
    }
}
