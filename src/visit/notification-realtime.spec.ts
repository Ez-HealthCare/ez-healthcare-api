import 'reflect-metadata';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Request, Response } from 'express';
import { WebSocket } from 'ws';
import { ReceptionRealtimeService } from './reception-realtime.service';
import { Role } from '../user/enums/role.enum';

test('patient socket only receives refresh signals after successful calls and Lab mutations', async () => {
  const realtime = new ReceptionRealtimeService({} as never, {} as never);
  const server = createServer((req, res) => {
    const path = req.url!;
    realtime.afterMutation({ method: req.method, path } as Request, res as Response, () => {
      res.statusCode = req.headers['x-test-fail'] ? 409 : 200;
      res.end();
    });
  });
  const origin = 'http://localhost';
  realtime.attach(server, [origin]);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + (server.address() as AddressInfo).port;
  const client = new WebSocket(
    'ws://' + host + '/api/reception/live',
    ['reception-live', realtime.issueGrant(Role.PATIENT).token],
    { origin },
  );
  const events: string[] = [];
  client.on('message', (frame) => events.push(frame.toString()));
  try {
    await once(client, 'open');
    await fetch('http://' + host + '/api/visits/v/call', {
      method: 'PUT',
      headers: { 'x-test-fail': 'true' },
    });
    for (const [method, path] of [
      ['PUT', 'visits/v/reception/call'],
      ['POST', 'visits/v/triage/start'],
      ['PUT', 'visits/v/call'],
      ['POST', 'paraclinical/s/start'],
      ['POST', 'paraclinical/s/result'],
    ]) {
      const received = once(client, 'message');
      await fetch('http://' + host + '/api/' + path, { method });
      await received;
    }
    expect(events.map((frame) => JSON.parse(frame))).toEqual(
      ['reception', 'triage', 'clinic', 'clinic', 'clinic'].map((station) => ({
        type: station + '.queue.updated',
      })),
    );
  } finally {
    client.terminate();
    realtime.onModuleDestroy();
    server.close();
  }
});
