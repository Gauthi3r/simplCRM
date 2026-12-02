/**
 * An in-memory `McpOAuthStore`, for tests and nothing else.
 *
 * It keeps the two Firestore transaction properties the OAuth code depends
 * on, so a test that passes here cannot pass by relying on something the
 * production adapter would refuse:
 *
 * - **Every read before the first write.** Firestore throws on a read after a
 *   write in the same transaction; so does this.
 * - **Nothing is committed unless the callback returns.** Writes are staged and
 *   applied only after it resolves, which is why a refusal that must still
 *   write is returned from the callback rather than thrown inside it.
 *
 * Records are copied on the way in and out, so a caller mutating what it read
 * cannot reach the stored value.
 */

import type {
  McpAuthRequestRecord,
  McpClientRecord,
  McpGrantRecord,
  McpOAuthReads,
  McpOAuthStore,
  McpOAuthTransaction,
  McpTokenRecord,
} from "./mcp-oauth";

type Tables = {
  clients: Map<string, McpClientRecord>;
  authRequests: Map<string, McpAuthRequestRecord>;
  grants: Map<string, McpGrantRecord>;
  tokens: Map<string, McpTokenRecord>;
};

function copy<T extends object>(record: T): T {
  const clone = { ...record } as Record<string, unknown>;
  for (const [key, value] of Object.entries(clone)) {
    if (Array.isArray(value)) {
      clone[key] = [...value];
    }
  }
  return clone as T;
}

function readFrom<T extends object>(table: Map<string, T>, id: string): T | null {
  const record = table.get(id);
  return record === undefined ? null : copy(record);
}

export type MemoryMcpOAuthStore = McpOAuthStore & {
  tables: Tables;
  /** How many transactions committed, for asserting that a refusal wrote nothing. */
  commits(): number;
};

export function createMemoryMcpOAuthStore(): MemoryMcpOAuthStore {
  const tables: Tables = {
    clients: new Map(),
    authRequests: new Map(),
    grants: new Map(),
    tokens: new Map(),
  };
  let commitCount = 0;

  function reads(): McpOAuthReads {
    return {
      async getClient(id) {
        return readFrom(tables.clients, id);
      },
      async getAuthRequest(id) {
        return readFrom(tables.authRequests, id);
      },
      async getGrant(id) {
        return readFrom(tables.grants, id);
      },
      async getToken(hash) {
        return readFrom(tables.tokens, hash);
      },
    };
  }

  return {
    tables,
    commits: () => commitCount,
    reads,
    async transaction<T>(operation: (transaction: McpOAuthTransaction) => Promise<T>): Promise<T> {
      const staged: Array<() => void> = [];
      const plain = reads();

      function guardRead(): void {
        if (staged.length > 0) {
          throw new Error("Firestore transactions require all reads before any write.");
        }
      }

      function stage<R extends object>(table: Map<string, R>, id: string, record: R): void {
        const value = copy(record);
        staged.push(() => table.set(id, value));
      }

      const transaction: McpOAuthTransaction = {
        async getClient(id) {
          guardRead();
          return plain.getClient(id);
        },
        async getAuthRequest(id) {
          guardRead();
          return plain.getAuthRequest(id);
        },
        async getGrant(id) {
          guardRead();
          return plain.getGrant(id);
        },
        async getToken(hash) {
          guardRead();
          return plain.getToken(hash);
        },
        setClient: (id, record) => stage(tables.clients, id, record),
        setAuthRequest: (id, record) => stage(tables.authRequests, id, record),
        setGrant: (id, record) => stage(tables.grants, id, record),
        setToken: (hash, record) => stage(tables.tokens, hash, record),
      };

      const result = await operation(transaction);
      for (const apply of staged) {
        apply();
      }
      if (staged.length > 0) {
        commitCount += 1;
      }
      return result;
    },

    async recentRegistrations(since, limit) {
      const recent = [...tables.clients.values()]
        .filter((client) => client.cappedAt !== null && client.cappedAt.getTime() >= since.getTime())
        .slice(0, limit);
      return { registered: recent.length, unapproved: recent.filter((client) => client.grantedAt === null).length };
    },

    async listUnrevokedGrants(limit) {
      return [...tables.grants.entries()]
        .filter(([, grant]) => grant.revokedAt === null)
        .slice(0, limit)
        .map(([grantId, grant]) => ({ grantId, grant: copy(grant) }));
    },

    async deleteTokensOfGrant(grantId) {
      let deleted = 0;
      for (const [hash, token] of tables.tokens) {
        if (token.grantId === grantId) {
          tables.tokens.delete(hash);
          deleted += 1;
        }
      }
      return deleted;
    },
  };
}
