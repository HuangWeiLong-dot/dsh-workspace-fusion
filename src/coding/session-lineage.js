import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dshHomePath } from '@deepseek-ai/dsh-home-paths';
export const SESSION_LINEAGE_FILE_VERSION = 1;
/** harness home 下的 session-lineage.json,原子写(与 worktree-lineage.json 同款纪律)。 */
export function createFileSessionLineageStore(homeDir = dshHomePath()) {
    const file = join(homeDir, 'session-lineage.json');
    async function readEdges() {
        try {
            const parsed = JSON.parse(await readFile(file, 'utf8'));
            if (parsed.version !== SESSION_LINEAGE_FILE_VERSION || typeof parsed.edges !== 'object' || parsed.edges === null) {
                return {};
            }
            return parsed.edges;
        }
        catch {
            return {};
        }
    }
    async function writeEdges(edges) {
        await mkdir(dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify({ version: SESSION_LINEAGE_FILE_VERSION, edges }, null, 2), 'utf8');
        await rename(tmp, file);
    }
    return {
        async readAll() {
            return readEdges();
        },
        async writeEdge(childId, edge) {
            const edges = await readEdges();
            edges[childId] = edge;
            await writeEdges(edges);
        },
        async childrenOf(sourceId) {
            const edges = await readEdges();
            const out = {};
            for (const [childId, edge] of Object.entries(edges)) {
                if (edge.sourceId === sourceId)
                    out[childId] = edge;
            }
            return out;
        },
        async removeEdge(childId) {
            const edges = await readEdges();
            if (!(childId in edges))
                return false;
            delete edges[childId];
            await writeEdges(edges);
            return true;
        },
    };
}
//# sourceMappingURL=session-lineage.js.map