import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { pool } from './db/pool';
import { createLegacyExpressApp } from './app';

async function bootstrap() {
  const legacyApp = createLegacyExpressApp(pool);
  const app = await NestFactory.create(AppModule, new ExpressAdapter(legacyApp), {
    bodyParser: false,
  });
  const port = Number(process.env.PORT ?? 4000);

  await app.listen(port);
  console.info(`SPV NestJS API running on port ${port}`);
}

void bootstrap();
