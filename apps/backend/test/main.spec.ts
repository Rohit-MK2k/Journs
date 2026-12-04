import 'reflect-metadata';
import * as bootstrapModule from '../src/bootstrap';
import { run, loadEnvironment } from '../src/main';

describe('Main Entrypoint', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should load environment and invoke application bootstrap', async () => {
    const bootstrapSpy = jest.spyOn(bootstrapModule, 'bootstrap').mockResolvedValue(undefined);

    await run();

    expect(bootstrapSpy).toHaveBeenCalledTimes(1);
    bootstrapSpy.mockRestore();
  });

  it('should attempt process.loadEnvFile safely without throwing error when absent', () => {
    const originalLoadEnvFile = (process as any).loadEnvFile;
    try {
      (process as any).loadEnvFile = jest.fn(() => {
        throw new Error('ENOENT: no such file or directory, open .env');
      });

      expect(() => loadEnvironment()).not.toThrow();
    } finally {
      (process as any).loadEnvFile = originalLoadEnvFile;
    }
  });
});
