import { detectDatabaseType } from '../../src/lib/data/sql-import/sql-dialect.js';

// The interactive importer intentionally accepts weak hints. Before choosing a
// real replay runtime, ignore data/comments and require a dialect-specific form.
function structure(sql, backslashEscapes) {
    const escapedQuote =
        /'(?:''|\\.|[^'\\])*(?:'|$)|"(?:""|\\.|[^"\\])*(?:"|$)|`(?:``|\\.|[^`\\])*(?:`|$)/
            .source;
    const standardQuote =
        /'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*(?:"|$)|`(?:``|[^`])*(?:`|$)/.source;
    const escapedPgString = /\b[eE]'(?:''|\\.|[^'\\])*(?:'|$)/.source;
    const otherTokens =
        /\[(?:\]\]|[^\]])*\]|(\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?(?:\1|$)|\/\*|--[^\n]*|#[^\n]*/
            .source;
    const token = new RegExp(
        `${escapedPgString}|${backslashEscapes ? escapedQuote : standardQuote}|${otherTokens}`,
        'g'
    );
    const parts = [];
    let cursor = 0;
    for (let match = token.exec(sql); match; match = token.exec(sql)) {
        let end = token.lastIndex;
        let value = match[0];
        if (value === '/*') {
            let depth = 1;
            while (end < sql.length && depth) {
                if (sql.startsWith('/*', end)) {
                    depth++;
                    end += 2;
                } else if (sql.startsWith('*/', end)) {
                    depth--;
                    end += 2;
                } else end++;
            }
            value = sql.slice(match.index, end);
            token.lastIndex = end;
        }
        const masked = value.startsWith('`')
            ? '`identifier`'
            : value.startsWith('[')
              ? '[identifier]'
              : value.replace(/[^\n\r]/g, ' ');
        parts.push(sql.slice(cursor, match.index), masked);
        cursor = end;
    }
    parts.push(sql.slice(cursor));
    return parts.join('');
}

function candidatesForStructure(text) {
    const detected =
        detectDatabaseType(text) ?? detectDatabaseType(text.toUpperCase());
    if (!detected) return [];
    const specific = {
        postgresql:
            /\bSELECT\s+pg_catalog\.set_config\s*\(|\bALTER\s+TABLE\s+ONLY\s/i.test(
                text
            ),
        sql_server:
            (/\bSET\s+ANSI_NULLS\s+ON\b/i.test(text) &&
                /\bSET\s+QUOTED_IDENTIFIER\s+ON\b/i.test(text)) ||
            (/\bCREATE\s+TABLE\b/i.test(text) &&
                /\bIDENTITY\s*\(\s*\d+\s*,\s*\d+\s*\)/i.test(text)),
        mysql:
            /\bENGINE\s*=\s*(?:InnoDB|MyISAM|MEMORY|ARCHIVE)\b/i.test(text) &&
            /\bAUTO_INCREMENT\b|\bDEFAULT\s+CHARSET\s*=/i.test(text),
        sqlite:
            /(?:^|;)\s*PRAGMA\s+(?:(?:main|temp)\.)?(?:foreign_keys|journal_mode|user_version|application_id|table_info|schema_version|encoding|synchronous)\b/i.test(
                text
            ) || /\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/i.test(text),
        oracle:
            /\bCREATE\s+TABLE\b/i.test(text) &&
            /\bVARCHAR2\s*\(\s*\d+/i.test(text) &&
            /\bNUMBER\s*\(|\bPCTFREE\s+\d+|\bTABLESPACE\s+\w+/i.test(text),
    };
    // A guard never invents an engine rejected by the shared detector.
    if (!specific[detected]) return [];
    return Object.keys(specific)
        .filter((engine) => specific[engine])
        .flatMap((engine) =>
            engine === 'mysql' ? ['mysql', 'mariadb'] : [engine]
        );
}

function candidates(sql) {
    const escaped = candidatesForStructure(structure(sql, true));
    const standard = candidatesForStructure(structure(sql, false));
    // Unknown dialect means unknown string-escape rules. A disagreement must
    // request a choice rather than treating string contents as executable SQL.
    return escaped.length === standard.length &&
        escaped.every((engine) => standard.includes(engine))
        ? escaped
        : [];
}

export function detectDatabaseFromSQL(input, source) {
    const evidence = source.files.flatMap((path) => {
        if (!path.endsWith('.sql')) return [];
        const engines = candidates(input.get(path) ?? '');
        return engines.length ? [{ path, engines }] : [];
    });
    const engines = [
        ...new Set(evidence.flatMap((item) => item.engines)),
    ].sort();
    return {
        status:
            engines.length === 1
                ? 'detected'
                : engines.length > 1
                  ? 'ambiguous'
                  : 'unknown',
        engines,
        evidence,
    };
}
