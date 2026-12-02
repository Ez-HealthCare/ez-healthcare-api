import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ApiConfigService } from './config/api-config.service';

const HEALTH_QUERY_TIMEOUT_MS = 3_000;

export interface HealthCheckResult {
  status: 'ok';
  database: 'up';
  commitSha: string | null;
  uptimeSeconds: number;
  timestamp: string;
}

@Injectable()
export class AppService {
  constructor(
    @Optional() private readonly dataSource?: DataSource,
    @Optional() private readonly apiConfig?: ApiConfigService,
  ) {}

  getHello(): string {
    return 'Hello World!';
  }

  /**
   * Verifies API process responsiveness and active PostgreSQL connectivity within a bounded timeout.
   */
  async checkHealth(): Promise<HealthCheckResult> {
    const timestamp = new Date().toISOString();
    if (!this.dataSource) {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'down',
        timestamp,
      });
    }

    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error('Database health check timed out'));
        }, HEALTH_QUERY_TIMEOUT_MS);
      });

      await Promise.race([this.dataSource.query('SELECT 1'), timeoutPromise]);
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'down',
        timestamp,
      });
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }

    return {
      status: 'ok',
      database: 'up',
      commitSha: this.apiConfig?.commitSha ?? null,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp,
    };
  }
}
