import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { APP_CONFIG, AppConfig } from './config/app-config';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { RequestContextMiddleware } from './common/request-context.middleware';

/** Shared app setup, used by main.ts and the e2e tests. */
export function configureApp(app: INestApplication, options: { swagger?: boolean } = {}): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  app.setGlobalPrefix('api');
  const requestContext = new RequestContextMiddleware();
  app.use(requestContext.use.bind(requestContext));
  app.use(
    helmet({
      // Swagger UI needs inline scripts/styles; the API itself only returns JSON/CSV.
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.enableCors({
    origin: config.corsOrigins,
    credentials: false,
    exposedHeaders: ['x-trace-id', 'content-disposition', 'x-row-count'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();

  if (options.swagger !== false) {
    const doc = new DocumentBuilder()
      .setTitle('RetailView API')
      .setDescription('Sales, Store, Stock, Customer and Supplier APIs (backend-for-frontend for the RetailView portal)')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc), { jsonDocumentUrl: 'api/docs-json' });
  }
}
