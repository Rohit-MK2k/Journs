import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, cosineDistance, eq } from 'drizzle-orm';
import {
  DATABASE_CONNECTION,
  type DrizzleDatabase,
  type EmbeddingProvider,
  entries,
  entryEmbeddings,
} from '@journ/common';
import { VectorSearchProvider } from '../../interfaces/vector-search-provider.interface';
import { Entry, VectorSearchResult } from '../../domain';

export { CANONICAL_EMBEDDING_MODEL, resolveEmbeddingModelConfig } from '@journ/common';

@Injectable()
export class PgVectorSearchProvider implements VectorSearchProvider {
  private readonly logger = new Logger(PgVectorSearchProvider.name);

  constructor(
    @Inject('EmbeddingProvider') private readonly embeddingProvider: EmbeddingProvider,
    @Inject(DATABASE_CONNECTION) private readonly db: DrizzleDatabase,
  ) {}

  async indexEntry(uid: string, entry: Entry): Promise<void> {
    try {
      if (!entry.text || entry.text.trim().length === 0) {
        this.logger.warn(`Skipping vector indexing for entry ${entry.id}: empty text`);
        return;
      }

      const embedding = await this.embeddingProvider.embed(entry.text);
      if (!embedding.length) {
        this.logger.warn(
          `Skipping vector indexing for entry ${entry.id}: embedding generation returned empty`,
        );
        return;
      }

      const now = new Date();
      await this.db
        .insert(entryEmbeddings)
        .values({
          entryId: entry.id,
          userId: uid,
          model: this.embeddingProvider.canonicalModel,
          embedding,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: entryEmbeddings.entryId,
          set: {
            userId: uid,
            model: this.embeddingProvider.canonicalModel,
            embedding,
            updatedAt: now,
          },
        });

      this.logger.log(`Indexed entry ${entry.id} with pgvector for user ${uid}`);
    } catch (e) {
      this.logger.error(`Failed to index entry ${entry.id}`, e);
      throw e;
    }
  }

  async removeEntry(uid: string, entryId: string): Promise<void> {
    try {
      await this.db
        .delete(entryEmbeddings)
        .where(and(eq(entryEmbeddings.entryId, entryId), eq(entryEmbeddings.userId, uid)));

      await this.db
        .update(entries)
        .set({ vectorIndexed: false })
        .where(and(eq(entries.id, entryId), eq(entries.userId, uid)));

      this.logger.log(`Removed pgvector embedding for entry ${entryId}`);
    } catch (e) {
      this.logger.error(`Failed to remove vector for entry ${entryId}`, e);
      throw e;
    }
  }

  async removeAll(uid: string): Promise<void> {
    try {
      await this.db.delete(entryEmbeddings).where(eq(entryEmbeddings.userId, uid));
      await this.db
        .update(entries)
        .set({ vectorIndexed: false })
        .where(eq(entries.userId, uid));

      this.logger.log(`Purged pgvector embeddings for user ${uid}`);
    } catch (e) {
      this.logger.error(`Failed to purge pgvector embeddings for user ${uid}`, e);
      throw e;
    }
  }

  async semanticSearch(uid: string, query: string): Promise<VectorSearchResult[]> {
    try {
      if (!query || query.trim().length === 0) {
        return [];
      }

      const queryEmbedding = await this.embeddingProvider.embed(query);
      if (!queryEmbedding.length) {
        this.logger.warn('Skipping semantic search: query embedding generation returned empty');
        return [];
      }

      const distanceExpr = cosineDistance(entryEmbeddings.embedding, queryEmbedding);

      const rows = (await this.db
        .select({
          entryId: entryEmbeddings.entryId,
          userId: entryEmbeddings.userId,
          distance: distanceExpr,
        })
        .from(entryEmbeddings)
        .where(
          and(
            eq(entryEmbeddings.userId, uid),
            eq(entryEmbeddings.model, this.embeddingProvider.canonicalModel),
          ),
        )
        .orderBy(asc(distanceExpr))
        .limit(10)) as { entryId: string; userId: string; distance: number }[];

      return rows.map((row) => ({
        distance: Number(row.distance ?? 0),
        entry: {
          id: row.entryId,
          uid: row.userId,
          text: '',
          date: new Date(),
          attachments: [],
          vectorIndexed: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      }));
    } catch (e) {
      this.logger.error('Failed to perform pgvector semantic search', e);
      return [];
    }
  }
}
