import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { BETTER_AUTH } from '@journ/common';
import { createApp } from '../src/bootstrap';
import { AppModule } from '../src/app.module';

describe('Bootstrap createApp', () => {
  it('should create Nest app with bodyParser disabled and mount /api/auth/* before JSON middleware', async () => {
    const serverAllMock = jest.fn();
    const serverUseMock = jest.fn();
    const handlerMock = jest.fn();

    const fakeApp = {
      enableCors: jest.fn(),
      useGlobalPipes: jest.fn(),
      get: jest.fn((token) => (token === BETTER_AUTH ? { handler: handlerMock } : undefined)),
      getHttpAdapter: () => ({
        getInstance: () => ({
          all: serverAllMock,
          use: serverUseMock,
        }),
      }),
    };

    const createSpy = jest.spyOn(NestFactory, 'create').mockResolvedValue(fakeApp as any);

    try {
      const app = await createApp();
      expect(app).toBe(fakeApp);
      expect(createSpy).toHaveBeenCalledWith(AppModule, { bodyParser: false });
      expect(fakeApp.enableCors).toHaveBeenCalledWith({ origin: true, credentials: true });
      expect(serverAllMock).toHaveBeenCalledWith('/api/auth/*', expect.any(Function));
      expect(serverUseMock).toHaveBeenCalledTimes(2);

      // Ensure /api/auth/* route was registered before express.json() / express.urlencoded()
      const allOrder = serverAllMock.mock.invocationCallOrder[0];
      const useOrder = serverUseMock.mock.invocationCallOrder[0];
      expect(allOrder).toBeLessThan(useOrder);
    } finally {
      createSpy.mockRestore();
    }
  });
});
