import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { jest } from '@jest/globals';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ApiConfigService } from './config/api-config.service';
import { ReceptionRealtimeService } from './visit/reception-realtime.service';

it('wires realtime and the API prefix before listening on the configured port', async () => {
  const config = { port: 4512, corsOrigins: ['http://localhost:3000'] };
  const realtime = { attach: jest.fn(), afterMutation: jest.fn() };
  const moduleRef = await Test.createTestingModule({
    controllers: [AppController],
    providers: [
      AppService,
      { provide: ApiConfigService, useValue: config },
      { provide: ReceptionRealtimeService, useValue: realtime },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  const listen = jest.spyOn(app, 'listen').mockResolvedValue(undefined);
  const prefix = jest.spyOn(app, 'setGlobalPrefix');
  const use = jest.spyOn(app, 'use');
  jest.spyOn(NestFactory, 'create').mockResolvedValue(app);
  try {
    await import('./main');
    expect(prefix).toHaveBeenCalledWith('api');
    expect(realtime.attach).toHaveBeenCalledWith(app.getHttpServer(), config.corsOrigins);
    expect(use).toHaveBeenCalledWith(realtime.afterMutation);
    expect(listen).toHaveBeenCalledWith(config.port);
    expect(realtime.attach.mock.invocationCallOrder[0]).toBeLessThan(
      listen.mock.invocationCallOrder[0],
    );
  } finally {
    jest.restoreAllMocks();
    await app.close();
  }
});
