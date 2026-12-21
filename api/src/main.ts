import 'reflect-metadata';
import { startTelemetry } from './telemetry/otel';
startTelemetry(); // must run before Nest and its HTTP stack load

import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { APP_CONFIG, AppConfig } from './config/app-config';
import { logger } from './common/json-logger';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger, bufferLogs: true });
  configureApp(app);
  const config = app.get<AppConfig>(APP_CONFIG);
  await app.listen(config.port, '0.0.0.0');
  logger.log({ msg: 'RetailView API listening', port: config.port, authMode: config.auth.mode }, 'Bootstrap');
}

bootstrap().catch((err: Error) => {
  logger.error({ msg: 'failed to start', error: err.message }, err.stack, 'Bootstrap');
  process.exit(1);
});
