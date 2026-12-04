import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageProvider, UploadUrlResult } from '../../interfaces/storage-provider.interface';

export interface S3StorageConfig {
  endpoint?: string;
  publicEndpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface S3StorageClients {
  internalClient: S3Client;
  presignClient: S3Client;
  signUrl?: typeof getSignedUrl;
}

const UPLOAD_URL_TTL_SECONDS = 15 * 60;
const READ_URL_TTL_SECONDS = 7 * 24 * 60 * 60;

@Injectable()
export class S3StorageProvider implements StorageProvider {
  private readonly logger = new Logger(S3StorageProvider.name);
  private readonly config: S3StorageConfig | null;
  private readonly missingVars: string[];
  private readonly internalClient: S3Client | null;
  private readonly presignClient: S3Client | null;
  private readonly signUrl: typeof getSignedUrl;

  constructor(@Optional() customClients?: S3StorageClients) {
    const isDevOrTest =
      process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

    const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
    const publicEndpoint = process.env.S3_PUBLIC_ENDPOINT?.trim() || endpoint;
    const region = process.env.S3_REGION?.trim() || 'us-east-1';
    const bucket = process.env.S3_BUCKET?.trim() || '';
    const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() || '';
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() || '';
    const forcePathStyle =
      process.env.S3_FORCE_PATH_STYLE !== undefined
        ? process.env.S3_FORCE_PATH_STYLE === 'true'
        : Boolean(endpoint);

    const missing: string[] = [];
    if (!bucket) missing.push('S3_BUCKET');
    if (!accessKeyId) missing.push('S3_ACCESS_KEY_ID');
    if (!secretAccessKey) missing.push('S3_SECRET_ACCESS_KEY');
    if (!endpoint && !process.env.S3_REGION?.trim()) {
      missing.push('S3_ENDPOINT or S3_REGION');
    }

    this.missingVars = missing;
    this.signUrl = customClients?.signUrl ?? getSignedUrl;

    if (missing.length > 0 && !customClients) {
      if (!isDevOrTest) {
        throw new Error(
          `FATAL: Missing required S3 storage environment variables outside development/test: ${missing.join(', ')}. Deployment aborted.`,
        );
      }
      this.logger.warn(
        `S3 storage is not configured (missing: ${missing.join(', ')}). Storage operations will fail until configured.`,
      );
      this.config = null;
      this.internalClient = null;
      this.presignClient = null;
      return;
    }

    this.config = {
      endpoint,
      publicEndpoint,
      region,
      bucket: bucket || 'test-bucket',
      accessKeyId: accessKeyId || 'test-access-key',
      secretAccessKey: secretAccessKey || 'test-secret-key',
      forcePathStyle,
    };

    if (customClients) {
      this.internalClient = customClients.internalClient;
      this.presignClient = customClients.presignClient;
      return;
    }

    const baseClientConfig = {
      region: this.config.region,
      forcePathStyle: this.config.forcePathStyle,
      credentials: {
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
      },
    };

    this.internalClient = new S3Client({
      ...baseClientConfig,
      ...(this.config.endpoint ? { endpoint: this.config.endpoint } : {}),
    });

    if (this.config.publicEndpoint && this.config.publicEndpoint !== this.config.endpoint) {
      this.presignClient = new S3Client({
        ...baseClientConfig,
        endpoint: this.config.publicEndpoint,
      });
    } else {
      this.presignClient = this.internalClient;
    }
  }

  private assertConfigured(operation: string): {
    config: S3StorageConfig;
    internalClient: S3Client;
    presignClient: S3Client;
  } {
    if (!this.config || !this.internalClient || !this.presignClient) {
      throw new Error(
        `Cannot execute storage operation "${operation}": missing ${this.missingVars.join(', ')}.`,
      );
    }
    return {
      config: this.config,
      internalClient: this.internalClient,
      presignClient: this.presignClient,
    };
  }

  async generateUploadUrl(
    uid: string,
    contentType: string,
    extension: string,
  ): Promise<UploadUrlResult> {
    const { config, presignClient } = this.assertConfigured('generateUploadUrl');
    const fileId = randomUUID();
    const filePath = `users/${uid}/attachments/${fileId}.${extension}`;

    try {
      const uploadUrl = await this.signUrl(
        presignClient,
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: filePath,
          ContentType: contentType,
        }),
        { expiresIn: UPLOAD_URL_TTL_SECONDS },
      );

      const publicUrl = await this.signUrl(
        presignClient,
        new GetObjectCommand({
          Bucket: config.bucket,
          Key: filePath,
        }),
        { expiresIn: READ_URL_TTL_SECONDS },
      );

      return { uploadUrl, publicUrl, filePath, fileId };
    } catch (error) {
      this.logger.error('Failed to generate S3 presigned upload URL', error);
      throw error;
    }
  }

  async getSignedReadUrl(filePath: string): Promise<string> {
    const { config, presignClient } = this.assertConfigured('getSignedReadUrl');
    try {
      return await this.signUrl(
        presignClient,
        new GetObjectCommand({
          Bucket: config.bucket,
          Key: filePath,
        }),
        { expiresIn: READ_URL_TTL_SECONDS },
      );
    } catch (error) {
      this.logger.error(`Failed to generate S3 signed read URL for: ${filePath}`, error);
      throw error;
    }
  }

  async deleteFile(filePath: string): Promise<void> {
    const { config, internalClient } = this.assertConfigured('deleteFile');
    try {
      await internalClient.send(
        new DeleteObjectCommand({
          Bucket: config.bucket,
          Key: filePath,
        }),
      );
    } catch (error: any) {
      if (
        error?.name === 'NoSuchKey' ||
        error?.Code === 'NoSuchKey' ||
        error?.$metadata?.httpStatusCode === 404
      ) {
        return;
      }
      this.logger.error(`Failed to delete S3 object: ${filePath}`, error);
      throw error;
    }
  }
}
