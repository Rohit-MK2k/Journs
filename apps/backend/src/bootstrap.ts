import { NestFactory } from '@nestjs/core';
import { ValidationPipe, INestApplication } from '@nestjs/common';
import * as express from 'express';
import { BETTER_AUTH, type BetterAuthInstance } from '@journ/common';
import { AppModule } from './app.module';

export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });

  app.enableCors({
    origin: true,
    credentials: true,
  });

  const betterAuth = app.get<BetterAuthInstance>(BETTER_AUTH);
  const server = app.getHttpAdapter().getInstance();

  // Mount Better Auth before JSON body parsing so toNodeHandler reads raw streams
  server.all('/api/auth/*', (req: express.Request, res: express.Response) => {
    return betterAuth.handler(req, res);
  });

  server.use(express.json());
  server.use(express.urlencoded({ extended: true }));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  return app;
}

export function resolvePort(): number {
  if (process.env.NEW_BACKEND_PORT) {
    const port = parseInt(process.env.NEW_BACKEND_PORT, 10);
    if (!isNaN(port)) return port;
  }
  if (process.env.BACKEND_PORT) {
    const port = parseInt(process.env.BACKEND_PORT, 10);
    if (!isNaN(port)) return port;
  }
  if (process.env.PORT) {
    const port = parseInt(process.env.PORT, 10);
    if (!isNaN(port)) return port;
  }
  return 8001;
}

export async function bootstrap(): Promise<void> {
  const app = await createApp();
  const port = resolvePort();
  await app.listen(port, '0.0.0.0');
  console.log(`Journ backend listening on port ${port}`);
}
