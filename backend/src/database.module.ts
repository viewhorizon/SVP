import { Global, Module } from '@nestjs/common';
import { db, pool } from './db/pool';

export const POSTGRES_POOL = Symbol('POSTGRES_POOL');
export const DRIZZLE_DATABASE = Symbol('DRIZZLE_DATABASE');

@Global()
@Module({
  providers: [
    { provide: POSTGRES_POOL, useValue: pool },
    { provide: DRIZZLE_DATABASE, useValue: db },
  ],
  exports: [POSTGRES_POOL, DRIZZLE_DATABASE],
})
export class DatabaseModule {}
