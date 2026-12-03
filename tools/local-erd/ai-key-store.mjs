import {
    lstat,
    mkdir,
    readFile,
    rename,
    rm,
    writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { stateDirectory } from './state-paths.mjs';
import { apiConnections } from './ai-api.mjs';
import { DomainLayoutError } from './ai-errors.mjs';

export function createAIKeyStore({ directory = stateDirectory() } = {}) {
    const file = path.join(directory, 'ai-credentials.json');
    async function read() {
        try {
            const info = await lstat(file);
            if (
                info.size > 32768 ||
                !info.isFile() ||
                info.isSymbolicLink() ||
                (process.platform !== 'win32' && info.mode & 0o077)
            )
                throw new Error();
            const data = JSON.parse(await readFile(file, 'utf8'));
            return Object.fromEntries(
                Object.values(apiConnections)
                    .map(({ variable }) => [
                        variable,
                        typeof data[variable] === 'string'
                            ? data[variable]
                            : '',
                    ])
                    .filter(([, value]) => value)
            );
        } catch (error) {
            if (error.code === 'ENOENT') return {};
            throw new DomainLayoutError(
                503,
                'AI_LAYOUT_CONFIG_ERROR',
                'Cannot read local AI credentials.'
            );
        }
    }
    async function set(connection, key) {
        const descriptor = Object.hasOwn(apiConnections, connection)
            ? apiConnections[connection]
            : undefined;
        if (
            !descriptor ||
            typeof key !== 'string' ||
            (key !== '' && !/^[\x21-\x7e]{8,8192}$/.test(key))
        )
            throw new DomainLayoutError(
                400,
                'AI_LAYOUT_INVALID_INPUT',
                'Choose an API provider and a valid key.'
            );
        const current = await read();
        if (key) current[descriptor.variable] = key;
        else delete current[descriptor.variable];
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const temporary = path.join(
            directory,
            `.ai-credentials-${randomUUID()}.tmp`
        );
        try {
            await writeFile(temporary, JSON.stringify(current), {
                mode: 0o600,
                flag: 'wx',
            });
            await rename(temporary, file);
        } finally {
            await rm(temporary, { force: true });
        }
    }
    return { read, set };
}
