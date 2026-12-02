import { ServiceUnavailableException } from '@nestjs/common';
import { jest } from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { ApiConfigService } from './config/api-config.service';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;
  let queryMock: jest.Mock<() => Promise<unknown>>;

  beforeEach(async () => {
    queryMock = jest.fn<() => Promise<unknown>>().mockResolvedValue([{ '?column?': 1 }]);
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: DataSource,
          useValue: { query: queryMock },
        },
        {
          provide: ApiConfigService,
          useValue: { commitSha: 'abc1234' },
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('health', () => {
    it('returns ok and database up when SELECT 1 succeeds', async () => {
      const result = await appController.getHealth();

      expect(queryMock).toHaveBeenCalledWith('SELECT 1');
      expect(result.status).toBe('ok');
      expect(result.database).toBe('up');
      expect(result.commitSha).toBe('abc1234');
      expect(typeof result.uptimeSeconds).toBe('number');
      expect(typeof result.timestamp).toBe('string');
    });

    it('throws ServiceUnavailableException when database query fails', async () => {
      queryMock.mockRejectedValueOnce(new Error('connection refused'));

      await expect(appController.getHealth()).rejects.toThrow(ServiceUnavailableException);
    });

    it('throws ServiceUnavailableException when database query times out', async () => {
      jest.useFakeTimers();
      try {
        queryMock.mockReturnValueOnce(new Promise(() => {}));
        const pending = appController.getHealth();
        const expectation = expect(pending).rejects.toThrow(ServiceUnavailableException);
        await jest.advanceTimersByTimeAsync(3_500);
        await expectation;
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
