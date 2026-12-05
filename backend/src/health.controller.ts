import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AppDatabase } from './db/pool';
import { DRIZZLE_DATABASE } from './database.module';

@Controller('health')
export class HealthController {
  constructor(@Inject(DRIZZLE_DATABASE) private readonly database: AppDatabase) {}

  @Get()
  async getHealth() {
    try {
      await this.database.execute(sql`SELECT 1`);
      return { ok: true, status: 'healthy', service: 'spv-api', database: 'available' };
    } catch {
      throw new ServiceUnavailableException({
        ok: false,
        status: 'database_unavailable',
        service: 'spv-api',
        database: 'unavailable',
      });
    }
  }
}
