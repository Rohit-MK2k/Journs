import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { eq, and, gte, or, desc, inArray } from 'drizzle-orm';
import {
  DATABASE_CONNECTION,
  type DrizzleDatabase,
  entries,
  entryPhotos,
  entryVoices,
  entryLocations,
} from '@journ/common';
import { EntryRepository } from '../../interfaces/entry-repository.interface';
import { Entry, CreateEntryInput } from '../../domain/entry';
import { Attachment } from '../../domain/attachment';

@Injectable()
export class PostgresEntryRepository implements EntryRepository {
  constructor(
    @Inject(DATABASE_CONNECTION)
    private readonly db: DrizzleDatabase,
  ) {}

  private mapRowToEntry(row: typeof entries.$inferSelect, attachments: Attachment[]): Entry {
    return {
      id: row.id,
      uid: row.userId,
      date: row.entryDate,
      text: row.text,
      summary: row.summary ?? undefined,
      vectorIndexed: row.vectorIndexed,
      lastAutosaveAt: row.lastAutosaveAt ?? undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      attachments,
    };
  }

  private async loadAttachmentsForEntries(entryIds: string[]): Promise<Map<string, Attachment[]>> {
    const map = new Map<string, Attachment[]>();
    for (const id of entryIds) {
      map.set(id, []);
    }
    if (entryIds.length === 0) return map;

    const [photos, voices, locations] = await Promise.all([
      this.db.select().from(entryPhotos).where(inArray(entryPhotos.entryId, entryIds)),
      this.db.select().from(entryVoices).where(inArray(entryVoices.entryId, entryIds)),
      this.db.select().from(entryLocations).where(inArray(entryLocations.entryId, entryIds)),
    ]);

    for (const p of photos) {
      map.get(p.entryId)?.push({
        id: p.id,
        entryId: p.entryId,
        type: 'photo',
        url: p.url,
        filePath: p.filePath ?? undefined,
        width: p.width ?? undefined,
        height: p.height ?? undefined,
        createdAt: p.createdAt,
      });
    }

    for (const v of voices) {
      map.get(v.entryId)?.push({
        id: v.id,
        entryId: v.entryId,
        type: 'voice',
        url: v.url,
        filePath: v.filePath ?? undefined,
        duration: v.duration ?? undefined,
        transcript: v.transcript ?? undefined,
        createdAt: v.createdAt,
      });
    }

    for (const l of locations) {
      map.get(l.entryId)?.push({
        id: l.id,
        entryId: l.entryId,
        type: 'location',
        lat: l.lat,
        lng: l.lng,
        locationLabel: l.locationLabel ?? undefined,
        createdAt: l.createdAt,
      });
    }

    for (const attachments of map.values()) {
      attachments.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    }

    return map;
  }

  async save(uid: string, input: CreateEntryInput): Promise<Entry> {
    const entryId = randomUUID();
    const now = new Date();
    const createdAttachments: Attachment[] = [];

    await this.db.transaction(async (tx) => {
      await tx.insert(entries).values({
        id: entryId,
        userId: uid,
        entryDate: input.date,
        text: input.text,
        summary: (input as any).summary ?? null,
        vectorIndexed: input.vectorIndexed ?? false,
        createdAt: now,
        updatedAt: now,
      });

      if (input.attachments && input.attachments.length > 0) {
        for (const att of input.attachments) {
          const attId = randomUUID();
          if (att.type === 'photo') {
            await tx.insert(entryPhotos).values({
              id: attId,
              entryId,
              userId: uid,
              url: att.url,
              filePath: (att as any).filePath ?? null,
              width: (att as any).width ?? null,
              height: (att as any).height ?? null,
              createdAt: now,
            });
            createdAttachments.push({
              id: attId,
              entryId,
              type: 'photo',
              url: att.url,
              filePath: (att as any).filePath ?? undefined,
              width: (att as any).width ?? undefined,
              height: (att as any).height ?? undefined,
              createdAt: now,
            });
          } else if (att.type === 'voice') {
            await tx.insert(entryVoices).values({
              id: attId,
              entryId,
              userId: uid,
              url: att.url,
              filePath: (att as any).filePath ?? null,
              duration: (att as any).duration ?? null,
              transcript: (att as any).transcript ?? null,
              createdAt: now,
            });
            createdAttachments.push({
              id: attId,
              entryId,
              type: 'voice',
              url: att.url,
              filePath: (att as any).filePath ?? undefined,
              duration: (att as any).duration ?? undefined,
              transcript: (att as any).transcript ?? undefined,
              createdAt: now,
            });
          } else if (att.type === 'location') {
            await tx.insert(entryLocations).values({
              id: attId,
              entryId,
              userId: uid,
              lat: (att as any).lat,
              lng: (att as any).lng,
              locationLabel: (att as any).locationLabel ?? null,
              createdAt: now,
            });
            createdAttachments.push({
              id: attId,
              entryId,
              type: 'location',
              lat: (att as any).lat,
              lng: (att as any).lng,
              locationLabel: (att as any).locationLabel ?? undefined,
              createdAt: now,
            });
          }
        }
      }
    });

    return {
      id: entryId,
      uid,
      date: input.date,
      text: input.text,
      summary: (input as any).summary ?? undefined,
      vectorIndexed: input.vectorIndexed ?? false,
      attachments: createdAttachments,
      createdAt: now,
      updatedAt: now,
    };
  }

  async update(
    uid: string,
    entryId: string,
    updates: Partial<Pick<Entry, 'text' | 'attachments' | 'vectorIndexed' | 'lastAutosaveAt' | 'summary' | 'embedding'>>,
  ): Promise<Entry> {
    const now = new Date();

    await this.db.transaction(async (tx) => {
      const entryUpdates: Record<string, any> = {
        updatedAt: now,
      };

      if (updates.text !== undefined) entryUpdates.text = updates.text;
      if (updates.summary !== undefined) entryUpdates.summary = updates.summary;
      if (updates.vectorIndexed !== undefined) entryUpdates.vectorIndexed = updates.vectorIndexed;
      if (updates.lastAutosaveAt !== undefined) entryUpdates.lastAutosaveAt = updates.lastAutosaveAt;

      await tx
        .update(entries)
        .set(entryUpdates)
        .where(and(eq(entries.id, entryId), eq(entries.userId, uid)));

      if (updates.attachments !== undefined) {
        await tx.delete(entryPhotos).where(eq(entryPhotos.entryId, entryId));
        await tx.delete(entryVoices).where(eq(entryVoices.entryId, entryId));
        await tx.delete(entryLocations).where(eq(entryLocations.entryId, entryId));

        for (const att of updates.attachments) {
          const attId = att.id || randomUUID();
          const attCreatedAt = att.createdAt || now;

          if (att.type === 'photo') {
            await tx.insert(entryPhotos).values({
              id: attId,
              entryId,
              userId: uid,
              url: att.url,
              filePath: (att as any).filePath ?? null,
              width: (att as any).width ?? null,
              height: (att as any).height ?? null,
              createdAt: attCreatedAt,
            });
          } else if (att.type === 'voice') {
            await tx.insert(entryVoices).values({
              id: attId,
              entryId,
              userId: uid,
              url: att.url,
              filePath: (att as any).filePath ?? null,
              duration: (att as any).duration ?? null,
              transcript: (att as any).transcript ?? null,
              createdAt: attCreatedAt,
            });
          } else if (att.type === 'location') {
            await tx.insert(entryLocations).values({
              id: attId,
              entryId,
              userId: uid,
              lat: (att as any).lat,
              lng: (att as any).lng,
              locationLabel: (att as any).locationLabel ?? null,
              createdAt: attCreatedAt,
            });
          }
        }
      }
    });

    const updated = await this.findById(uid, entryId);
    if (!updated) {
      throw new Error(`Entry ${entryId} not found after update`);
    }
    return updated;
  }

  async findById(uid: string, entryId: string): Promise<Entry | null> {
    const rows = await this.db
      .select()
      .from(entries)
      .where(and(eq(entries.id, entryId), eq(entries.userId, uid)));

    if (rows.length === 0) return null;

    const attachmentMap = await this.loadAttachmentsForEntries([entryId]);
    return this.mapRowToEntry(rows[0], attachmentMap.get(entryId) || []);
  }

  async findByDate(uid: string, date: Date): Promise<Entry | null> {
    const rows = await this.db
      .select()
      .from(entries)
      .where(and(eq(entries.userId, uid), eq(entries.entryDate, date)));

    if (rows.length === 0) return null;

    const attachmentMap = await this.loadAttachmentsForEntries([rows[0].id]);
    return this.mapRowToEntry(rows[0], attachmentMap.get(rows[0].id) || []);
  }

  async listByUser(uid: string): Promise<Entry[]> {
    const rows = (await this.db
      .select()
      .from(entries)
      .where(eq(entries.userId, uid))
      .orderBy(desc(entries.entryDate))) as (typeof entries.$inferSelect)[];

    if (rows.length === 0) return [];

    const attachmentMap = await this.loadAttachmentsForEntries(rows.map((r) => r.id));
    return rows.map((r) => this.mapRowToEntry(r, attachmentMap.get(r.id) || []));
  }

  async listRecent(uid: string, since: Date): Promise<Entry[]> {
    const rows = (await this.db
      .select()
      .from(entries)
      .where(
        and(
          eq(entries.userId, uid),
          or(gte(entries.createdAt, since), gte(entries.updatedAt, since)),
        ),
      )
      .orderBy(desc(entries.updatedAt))) as (typeof entries.$inferSelect)[];

    if (rows.length === 0) return [];

    const attachmentMap = await this.loadAttachmentsForEntries(rows.map((r) => r.id));
    return rows.map((r) => this.mapRowToEntry(r, attachmentMap.get(r.id) || []));
  }

  async delete(uid: string, entryId: string): Promise<void> {
    await this.db
      .delete(entries)
      .where(and(eq(entries.id, entryId), eq(entries.userId, uid)));
  }

  async deleteAll(uid: string): Promise<void> {
    await this.db.delete(entries).where(eq(entries.userId, uid));
  }
}
