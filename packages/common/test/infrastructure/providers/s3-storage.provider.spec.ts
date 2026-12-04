import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { S3StorageProvider } from '../../../src/infrastructure/providers/s3-storage.provider';

describe('S3StorageProvider', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('should throw fatal error outside development/test when S3 config is missing', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.S3_BUCKET;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;
    delete process.env.S3_ENDPOINT;
    delete process.env.S3_REGION;

    expect(() => new S3StorageProvider()).toThrow(/FATAL:/);
  });

  it('should warn on boot and throw explicit error on method calls in development/test when unconfigured', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.S3_BUCKET;
    delete process.env.S3_ACCESS_KEY_ID;
    delete process.env.S3_SECRET_ACCESS_KEY;
    delete process.env.S3_ENDPOINT;

    const provider = new S3StorageProvider();

    await expect(provider.generateUploadUrl('u1', 'image/png', 'png')).rejects.toThrow(
      /Cannot execute storage operation "generateUploadUrl"/,
    );
    await expect(provider.getSignedReadUrl('users/u1/attachments/a.png')).rejects.toThrow(
      /Cannot execute storage operation "getSignedReadUrl"/,
    );
    await expect(provider.deleteFile('users/u1/attachments/a.png')).rejects.toThrow(
      /Cannot execute storage operation "deleteFile"/,
    );
  });

  it('should sign upload and read URLs with presignClient (S3_PUBLIC_ENDPOINT) and delete with internalClient (S3_ENDPOINT)', async () => {
    process.env.NODE_ENV = 'test';
    process.env.S3_ENDPOINT = 'http://minio:9000';
    process.env.S3_PUBLIC_ENDPOINT = 'http://localhost:9000';
    process.env.S3_REGION = 'us-east-1';
    process.env.S3_BUCKET = 'journ-attachments';
    process.env.S3_ACCESS_KEY_ID = 'minioadmin';
    process.env.S3_SECRET_ACCESS_KEY = 'minioadmin';

    const internalClient = { send: jest.fn().mockResolvedValue({}) } as unknown as S3Client;
    const presignClient = { send: jest.fn() } as unknown as S3Client;
    const signUrlMock = jest
      .fn()
      .mockResolvedValueOnce('http://localhost:9000/journ-attachments/put-signed')
      .mockResolvedValueOnce('http://localhost:9000/journ-attachments/get-signed')
      .mockResolvedValueOnce('http://localhost:9000/journ-attachments/read-signed');

    const provider = new S3StorageProvider({
      internalClient,
      presignClient,
      signUrl: signUrlMock as any,
    });

    const upload = await provider.generateUploadUrl('user-1', 'audio/webm', 'webm');
    expect(upload.filePath).toMatch(/^users\/user-1\/attachments\/[0-9a-f-]+\.webm$/);
    expect(upload.fileId).toBeTruthy();
    expect(upload.uploadUrl).toBe('http://localhost:9000/journ-attachments/put-signed');
    expect(upload.publicUrl).toBe('http://localhost:9000/journ-attachments/get-signed');

    expect(signUrlMock).toHaveBeenNthCalledWith(
      1,
      presignClient,
      expect.any(PutObjectCommand),
      { expiresIn: 15 * 60 },
    );
    expect(signUrlMock).toHaveBeenNthCalledWith(
      2,
      presignClient,
      expect.any(GetObjectCommand),
      { expiresIn: 7 * 24 * 60 * 60 },
    );

    const readUrl = await provider.getSignedReadUrl(upload.filePath);
    expect(readUrl).toBe('http://localhost:9000/journ-attachments/read-signed');
    expect(signUrlMock).toHaveBeenNthCalledWith(
      3,
      presignClient,
      expect.any(GetObjectCommand),
      { expiresIn: 7 * 24 * 60 * 60 },
    );

    await provider.deleteFile(upload.filePath);
    expect(internalClient.send).toHaveBeenCalledWith(expect.any(DeleteObjectCommand));
  });

  it('should treat NoSuchKey / 404 as idempotent success on deleteFile and rethrow unexpected errors', async () => {
    process.env.NODE_ENV = 'test';
    process.env.S3_ENDPOINT = 'http://localhost:9000';
    process.env.S3_BUCKET = 'journ-attachments';
    process.env.S3_ACCESS_KEY_ID = 'minioadmin';
    process.env.S3_SECRET_ACCESS_KEY = 'minioadmin';

    const internalClient = {
      send: jest
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('Not found'), { name: 'NoSuchKey' }))
        .mockRejectedValueOnce(
          Object.assign(new Error('404'), { $metadata: { httpStatusCode: 404 } }),
        )
        .mockRejectedValueOnce(new Error('Network failure')),
    } as unknown as S3Client;

    const provider = new S3StorageProvider({
      internalClient,
      presignClient: internalClient,
    });

    await expect(provider.deleteFile('users/u1/attachments/missing1.png')).resolves.toBeUndefined();
    await expect(provider.deleteFile('users/u1/attachments/missing2.png')).resolves.toBeUndefined();
    await expect(provider.deleteFile('users/u1/attachments/fail.png')).rejects.toThrow(
      'Network failure',
    );
  });

  it('should construct separate S3Clients when S3_PUBLIC_ENDPOINT differs from S3_ENDPOINT and share when omitted', async () => {
    process.env.NODE_ENV = 'test';
    process.env.S3_ENDPOINT = 'http://minio:9000';
    process.env.S3_BUCKET = 'journ-attachments';
    process.env.S3_ACCESS_KEY_ID = 'minioadmin';
    process.env.S3_SECRET_ACCESS_KEY = 'minioadmin';
    delete process.env.S3_PUBLIC_ENDPOINT;

    const sharedProvider = new S3StorageProvider();
    expect((sharedProvider as any).internalClient).toBe((sharedProvider as any).presignClient);

    process.env.S3_PUBLIC_ENDPOINT = 'http://localhost:9000';
    const splitProvider = new S3StorageProvider();
    expect((splitProvider as any).internalClient).not.toBe((splitProvider as any).presignClient);

    const internalEndpoint = await (splitProvider as any).internalClient.config.endpoint();
    const presignEndpoint = await (splitProvider as any).presignClient.config.endpoint();
    expect(internalEndpoint.hostname).toBe('minio');
    expect(presignEndpoint.hostname).toBe('localhost');
  });
});
