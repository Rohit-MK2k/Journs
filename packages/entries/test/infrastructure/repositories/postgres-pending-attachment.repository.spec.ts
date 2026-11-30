import { PostgresPendingAttachmentRepository } from '../../../src/infrastructure/repositories/postgres-pending-attachment.repository';
import { PendingAttachment } from '../../../src/domain/pending-attachment.entity';

describe('PostgresPendingAttachmentRepository', () => {
  let repository: PostgresPendingAttachmentRepository;
  let mockDb: any;

  beforeEach(() => {
    mockDb = {
      insert: jest.fn().mockReturnValue({
        values: jest.fn().mockResolvedValue(undefined),
      }),
      delete: jest.fn().mockReturnValue({
        where: jest.fn().mockResolvedValue(undefined),
      }),
      select: jest.fn(),
    };

    repository = new PostgresPendingAttachmentRepository(mockDb);
  });

  it('create inserts pending attachment row', async () => {
    const pending: PendingAttachment = {
      id: 'pending-1',
      uid: 'user-1',
      filePath: 'staging/u1/photo.jpg',
      publicUrl: 'https://storage/preview.jpg',
      contentType: 'image/jpeg',
      createdAt: new Date(),
    };

    await repository.create(pending);

    expect(mockDb.insert).toHaveBeenCalledTimes(1);
  });

  it('delete removes pending attachment by ID', async () => {
    await repository.delete('pending-1');
    expect(mockDb.delete).toHaveBeenCalledTimes(1);
  });

  it('deleteMany removes multiple pending attachments by IDs', async () => {
    await repository.deleteMany(['p-1', 'p-2']);
    expect(mockDb.delete).toHaveBeenCalledTimes(1);

    mockDb.delete.mockClear();
    await repository.deleteMany([]);
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it('deleteByUrlsOrPaths removes matching identifiers', async () => {
    await repository.deleteByUrlsOrPaths(['url-1', 'path-1']);
    expect(mockDb.delete).toHaveBeenCalledTimes(1);

    mockDb.delete.mockClear();
    await repository.deleteByUrlsOrPaths([]);
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it('findOrphansBefore queries pending attachments before cutoff', async () => {
    const row = {
      id: 'p-old',
      userId: 'user-1',
      filePath: 'staging/old.jpg',
      publicUrl: 'https://preview/old.jpg',
      contentType: 'image/jpeg',
      createdAt: new Date('2026-11-01'),
    };

    mockDb.select.mockReturnValueOnce({
      from: jest.fn().mockReturnValueOnce({
        where: jest.fn().mockResolvedValueOnce([row]),
      }),
    });

    const orphans = await repository.findOrphansBefore(new Date('2026-11-10'));
    expect(orphans).toHaveLength(1);
    expect(orphans[0].id).toBe('p-old');
    expect(orphans[0].uid).toBe('user-1');
  });

  it('findById returns pending attachment when found', async () => {
    const row = {
      id: 'p-1',
      userId: 'user-1',
      filePath: 'staging/p1.jpg',
      publicUrl: 'https://preview/p1.jpg',
      contentType: 'image/jpeg',
      createdAt: new Date(),
    };

    mockDb.select.mockReturnValueOnce({
      from: jest.fn().mockReturnValueOnce({
        where: jest.fn().mockResolvedValueOnce([row]),
      }),
    });

    const result = await repository.findById('p-1');
    expect(result).not.toBeNull();
    expect(result!.id).toBe('p-1');
  });

  it('findById returns null when not found', async () => {
    mockDb.select.mockReturnValueOnce({
      from: jest.fn().mockReturnValueOnce({
        where: jest.fn().mockResolvedValueOnce([]),
      }),
    });

    const result = await repository.findById('not-found');
    expect(result).toBeNull();
  });
});
