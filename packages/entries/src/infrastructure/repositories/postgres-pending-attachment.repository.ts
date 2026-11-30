import { Inject, Injectable } from '@nestjs/common';
import { eq, inArray, or, lt } from 'drizzle-orm';
import {
  DATABASE_CONNECTION,
  type DrizzleDatabase,
  pendingAttachments,
} from '@journ/common';
import { PendingAttachmentRepository } from '../../interfaces/pending-attachment-repository.interface';
import { PendingAttachment } from '../../domain/pending-attachment.entity';

@Injectable()
export class PostgresPendingAttachmentRepository implements PendingAttachmentRepository {
  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: DrizzleDatabase,
  ) {}

  private mapRowToPending(row: typeof pendingAttachments.$inferSelect): PendingAttachment {
    return {
      id: row.id,
      uid: row.userId,
      filePath: row.filePath,
      publicUrl: row.publicUrl,
      contentType: row.contentType ?? undefined,
      createdAt: row.createdAt,
    };
  }

  async create(pending: PendingAttachment): Promise<void> {
    await this.db.insert(pendingAttachments).values({
      id: pending.id,
      userId: pending.uid,
      filePath: pending.filePath,
      publicUrl: pending.publicUrl,
      contentType: pending.contentType ?? null,
      createdAt: pending.createdAt,
    });
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(pendingAttachments).where(eq(pendingAttachments.id, id));
  }

  async deleteMany(ids: string[]): Promise<void> {
    if (!ids || ids.length === 0) return;
    await this.db.delete(pendingAttachments).where(inArray(pendingAttachments.id, ids));
  }

  async deleteByUrlsOrPaths(identifiers: string[]): Promise<void> {
    if (!identifiers || identifiers.length === 0) return;
    const uniqueIdentifiers = Array.from(new Set(identifiers)).filter(Boolean);
    if (uniqueIdentifiers.length === 0) return;

    await this.db
      .delete(pendingAttachments)
      .where(
        or(
          inArray(pendingAttachments.publicUrl, uniqueIdentifiers),
          inArray(pendingAttachments.filePath, uniqueIdentifiers),
          inArray(pendingAttachments.id, uniqueIdentifiers),
        ),
      );
  }

  async findOrphansBefore(date: Date): Promise<PendingAttachment[]> {
    const rows = await this.db
      .select()
      .from(pendingAttachments)
      .where(lt(pendingAttachments.createdAt, date));

    return (rows as (typeof pendingAttachments.$inferSelect)[]).map((r) => this.mapRowToPending(r));
  }

  async findById(id: string): Promise<PendingAttachment | null> {
    const rows = await this.db
      .select()
      .from(pendingAttachments)
      .where(eq(pendingAttachments.id, id));

    if (rows.length === 0) return null;
    return this.mapRowToPending(rows[0]);
  }
}
